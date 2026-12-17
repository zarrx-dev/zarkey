/**
 * The flow of the simulated sign-in, as a pure state machine: no DOM, no timers, no randomness of its own.
 * The page feeds it actions (with the current time and a random source) and draws whatever state comes out.
 *
 *   start -> requested -> match -> done
 *                 |
 *                 +-> wrong (a wrong number, or Deny)
 *                 +-> expired (60 seconds passed)
 *
 * Once a request has ended (wrong, expired, done) only `restart` does anything.
 */

export type TryState =
  | "start"
  | "requested"
  | "match"
  | "wrong"
  | "expired"
  | "done";

/** How long a request lives. */
export const REQUEST_MS = 60_000;

export interface TryModel {
  state: TryState;
  /** The number shown in the browser. 0 while there is no request. */
  code: number;
  /** The three numbers offered on the phone, in order. Empty while there is no request. */
  options: readonly number[];
  /** Time (ms) at which the request expires. 0 while there is no request. */
  deadline: number;
}

export type TryAction =
  | { type: "open"; now: number; random: () => number }
  | { type: "pick"; now: number; value: number }
  | { type: "deny"; now: number }
  | { type: "finger"; now: number }
  | { type: "tick"; now: number }
  | { type: "restart" };

export const INITIAL: TryModel = {
  state: "start",
  code: 0,
  options: [],
  deadline: 0,
};

/** A number from 10 to 99. */
export function randomNumber(random: () => number): number {
  return 10 + Math.floor(random() * 90);
}

/** Three different numbers, the right one among them, in random order. */
export function pickOptions(
  code: number,
  random: () => number,
): readonly number[] {
  const set = [code];
  while (set.length < 3) {
    const n = randomNumber(random);
    if (!set.includes(n)) set.push(n);
  }
  for (let i = set.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    const a = set[i] as number;
    set[i] = set[j] as number;
    set[j] = a;
  }
  return set;
}

/** Milliseconds left on a request, never below 0. */
export function remainingMs(model: TryModel, now: number): number {
  if (model.state !== "requested") return 0;
  return Math.max(0, model.deadline - now);
}

/** Share of the request time left, 0 to 100. */
export function remainingPercent(model: TryModel, now: number): number {
  return Math.min(100, (remainingMs(model, now) / REQUEST_MS) * 100);
}

/** 1:00, 0:59 ... 0:00. Rounds up, so the clock never shows 0:00 while time is left. */
export function formatTime(ms: number): string {
  const s = Math.max(0, Math.ceil(ms / 1000));
  const sec = s % 60;
  return `${Math.floor(s / 60)}:${sec < 10 ? "0" : ""}${sec}`;
}

function expireIfDue(model: TryModel, now: number): TryModel {
  if (model.state === "requested" && now >= model.deadline) {
    return { ...model, state: "expired" };
  }
  return model;
}

/** The next model for an action. An action that does not fit the state returns the same model. */
export function step(model: TryModel, action: TryAction): TryModel {
  if (action.type === "restart") return INITIAL;

  const current = expireIfDue(model, action.now);
  if (action.type === "tick") return current;
  // An action that arrives after the request ended changes nothing, except that the expiry itself is recorded.
  if (current !== model) return current;

  switch (action.type) {
    case "open": {
      if (model.state !== "start") return model;
      const code = randomNumber(action.random);
      return {
        state: "requested",
        code,
        options: pickOptions(code, action.random),
        deadline: action.now + REQUEST_MS,
      };
    }
    case "pick": {
      if (model.state !== "requested") return model;
      if (!model.options.includes(action.value)) return model;
      return {
        ...model,
        state: action.value === model.code ? "match" : "wrong",
      };
    }
    case "deny":
      return model.state === "requested" ? { ...model, state: "wrong" } : model;
    case "finger":
      return model.state === "match" ? { ...model, state: "done" } : model;
  }
}

/** Whether the request is over: nothing but a restart is accepted. */
export function isEnded(state: TryState): boolean {
  return state === "wrong" || state === "expired" || state === "done";
}

/** The line read out and shown above the demo. */
export const CAPTIONS: Record<TryState, string> = {
  start: "Click Zarkey in the toolbar.",
  requested: "Tap the same number on the phone.",
  wrong: "Sign-in denied.",
  match: "Confirm with your fingerprint.",
  done: "Signed in.",
  expired: "The request expired.",
};

/** Shown while the login is typed into the page, before "Signed in.". */
export const CAPTION_SENDING = "Sent to Brave on Linux.";

const STEP_INDEX: Record<TryState, number> = {
  start: 0,
  requested: 1,
  wrong: 1,
  expired: 1,
  match: 2,
  done: 3,
};

export interface StepView {
  done: boolean;
  fail: boolean;
  current: boolean;
}

/** Progress of the four steps (Open Zarkey, Match number, Fingerprint, Signed in) for a state. */
export function stepsFor(state: TryState): StepView[] {
  const cur = STEP_INDEX[state];
  return [0, 1, 2, 3].map((i) => ({
    done: i < cur || state === "done",
    fail: i === cur && (state === "wrong" || state === "expired"),
    current: i === cur,
  }));
}
