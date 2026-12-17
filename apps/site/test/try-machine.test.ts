import { describe, expect, it } from "vitest";
import {
  CAPTIONS,
  formatTime,
  INITIAL,
  isEnded,
  pickOptions,
  REQUEST_MS,
  randomNumber,
  remainingMs,
  remainingPercent,
  step,
  stepsFor,
  type TryModel,
} from "../src/scripts/try-machine.ts";

/** A repeatable random source. */
function seeded(seed: number): () => number {
  let a = seed;
  return () => {
    a = (Math.imul(a, 1664525) + 1013904223) >>> 0;
    return a / 4294967296;
  };
}

const T0 = 1_000;

function opened(seed = 1): TryModel {
  return step(INITIAL, { type: "open", now: T0, random: seeded(seed) });
}

function wrongValue(model: TryModel): number {
  const v = model.options.find((n) => n !== model.code);
  if (v === undefined) throw new Error("no wrong option");
  return v;
}

describe("numbers", () => {
  it("makes two-digit numbers", () => {
    const r = seeded(7);
    for (let i = 0; i < 500; i++) {
      const n = randomNumber(r);
      expect(n).toBeGreaterThanOrEqual(10);
      expect(n).toBeLessThanOrEqual(99);
    }
  });

  it("offers three different numbers with the right one among them", () => {
    for (let seed = 1; seed <= 200; seed++) {
      const m = opened(seed);
      expect(m.options).toHaveLength(3);
      expect(new Set(m.options).size).toBe(3);
      expect(m.options).toContain(m.code);
    }
  });

  it("does not always put the right number in the same place", () => {
    const places = new Set<number>();
    for (let seed = 1; seed <= 60; seed++) {
      const m = opened(seed);
      places.add(m.options.indexOf(m.code));
    }
    expect(places.size).toBe(3);
  });

  it("is repeatable for the same random source", () => {
    expect(pickOptions(42, seeded(3))).toEqual(pickOptions(42, seeded(3)));
  });
});

describe("opening", () => {
  it("starts idle with no number", () => {
    expect(INITIAL).toEqual({
      state: "start",
      code: 0,
      options: [],
      deadline: 0,
    });
  });

  it("opens a request that lasts 60 seconds", () => {
    const m = opened();
    expect(m.state).toBe("requested");
    expect(m.deadline).toBe(T0 + REQUEST_MS);
    expect(remainingMs(m, T0)).toBe(60_000);
    expect(remainingPercent(m, T0)).toBe(100);
    expect(remainingPercent(m, T0 + 30_000)).toBe(50);
  });

  it("ignores everything but open at the start", () => {
    expect(step(INITIAL, { type: "pick", now: T0, value: 12 })).toBe(INITIAL);
    expect(step(INITIAL, { type: "deny", now: T0 })).toBe(INITIAL);
    expect(step(INITIAL, { type: "finger", now: T0 })).toBe(INITIAL);
    expect(step(INITIAL, { type: "tick", now: T0 })).toBe(INITIAL);
  });

  it("ignores a second open", () => {
    const m = opened();
    expect(step(m, { type: "open", now: T0 + 5, random: seeded(99) })).toBe(m);
  });
});

describe("the right number", () => {
  it("moves on to the fingerprint", () => {
    const m = opened();
    const next = step(m, { type: "pick", now: T0 + 1, value: m.code });
    expect(next.state).toBe("match");
    expect(next.code).toBe(m.code);
  });

  it("signs in once the fingerprint is accepted", () => {
    const m = opened();
    const match = step(m, { type: "pick", now: T0 + 1, value: m.code });
    const done = step(match, { type: "finger", now: T0 + 2 });
    expect(done.state).toBe("done");
  });

  it("does not accept the fingerprint before the number is matched", () => {
    const m = opened();
    expect(step(m, { type: "finger", now: T0 + 1 })).toBe(m);
  });

  it("waits for the fingerprint without a time limit", () => {
    const m = opened();
    const match = step(m, { type: "pick", now: T0 + 1, value: m.code });
    const later = step(match, { type: "tick", now: T0 + 10 * REQUEST_MS });
    expect(later.state).toBe("match");
    expect(
      step(later, { type: "finger", now: T0 + 11 * REQUEST_MS }).state,
    ).toBe("done");
  });
});

describe("a wrong number", () => {
  it("ends the request", () => {
    const m = opened();
    const next = step(m, { type: "pick", now: T0 + 1, value: wrongValue(m) });
    expect(next.state).toBe("wrong");
  });

  it("ignores a number that was never offered", () => {
    const m = opened();
    const stray = [...Array(90).keys()]
      .map((i) => i + 10)
      .find((n) => !m.options.includes(n));
    if (stray === undefined) throw new Error("no stray number");
    expect(step(m, { type: "pick", now: T0 + 1, value: stray })).toBe(m);
  });
});

describe("deny", () => {
  it("ends the request", () => {
    expect(step(opened(), { type: "deny", now: T0 + 1 }).state).toBe("wrong");
  });

  it("does nothing once the number is matched", () => {
    const m = opened();
    const match = step(m, { type: "pick", now: T0 + 1, value: m.code });
    expect(step(match, { type: "deny", now: T0 + 2 })).toBe(match);
  });
});

describe("expiry", () => {
  it("keeps the request alive until the last moment", () => {
    const m = opened();
    expect(step(m, { type: "tick", now: T0 + REQUEST_MS - 1 })).toBe(m);
    expect(remainingMs(m, T0 + REQUEST_MS - 1)).toBe(1);
  });

  it("expires at the deadline", () => {
    const m = opened();
    expect(step(m, { type: "tick", now: T0 + REQUEST_MS }).state).toBe(
      "expired",
    );
    expect(step(m, { type: "tick", now: T0 + 5 * REQUEST_MS }).state).toBe(
      "expired",
    );
  });

  it("never reports negative time", () => {
    const m = opened();
    expect(remainingMs(m, T0 + 10 * REQUEST_MS)).toBe(0);
    expect(remainingPercent(m, T0 + 10 * REQUEST_MS)).toBe(0);
  });

  it("refuses a tap that arrives after the deadline, even before a tick ran", () => {
    const m = opened();
    const late = T0 + REQUEST_MS + 10;
    expect(step(m, { type: "pick", now: late, value: m.code }).state).toBe(
      "expired",
    );
    expect(step(m, { type: "deny", now: late }).state).toBe("expired");
  });
});

describe("after the request has ended", () => {
  function ended(): Record<string, TryModel> {
    const m = opened();
    const match = step(m, { type: "pick", now: T0 + 1, value: m.code });
    return {
      wrong: step(m, { type: "deny", now: T0 + 1 }),
      expired: step(m, { type: "tick", now: T0 + REQUEST_MS }),
      done: step(match, { type: "finger", now: T0 + 2 }),
    };
  }

  it("accepts no action but a restart", () => {
    for (const [name, model] of Object.entries(ended())) {
      const m = opened();
      const late = T0 + 100;
      expect(isEnded(model.state), name).toBe(true);
      expect(
        step(model, { type: "open", now: late, random: seeded(5) }),
        name,
      ).toBe(model);
      expect(
        step(model, { type: "pick", now: late, value: m.code }),
        name,
      ).toBe(model);
      expect(
        step(model, { type: "pick", now: late, value: model.code }),
        name,
      ).toBe(model);
      expect(step(model, { type: "deny", now: late }), name).toBe(model);
      expect(step(model, { type: "finger", now: late }), name).toBe(model);
      expect(step(model, { type: "tick", now: late }), name).toBe(model);
    }
  });

  it("does not revive an expired request through a late tick", () => {
    const expired = ended()["expired"] as TryModel;
    expect(step(expired, { type: "tick", now: T0 }).state).toBe("expired");
  });
});

describe("restart", () => {
  it("returns to the start from every state", () => {
    const m = opened();
    const match = step(m, { type: "pick", now: T0 + 1, value: m.code });
    const states: TryModel[] = [
      INITIAL,
      m,
      match,
      step(m, { type: "deny", now: T0 + 1 }),
      step(m, { type: "tick", now: T0 + REQUEST_MS }),
      step(match, { type: "finger", now: T0 + 2 }),
    ];
    for (const model of states) {
      expect(step(model, { type: "restart" })).toEqual(INITIAL);
    }
  });

  it("starts a fresh request with a new deadline", () => {
    const first = opened(1);
    const again = step(step(first, { type: "restart" }), {
      type: "open",
      now: T0 + 90_000,
      random: seeded(2),
    });
    expect(again.state).toBe("requested");
    expect(again.deadline).toBe(T0 + 90_000 + REQUEST_MS);
  });
});

describe("what the page shows", () => {
  it("formats the countdown, rounding up", () => {
    expect(formatTime(60_000)).toBe("1:00");
    expect(formatTime(59_001)).toBe("1:00");
    expect(formatTime(59_000)).toBe("0:59");
    expect(formatTime(9_500)).toBe("0:10");
    expect(formatTime(1)).toBe("0:01");
    expect(formatTime(0)).toBe("0:00");
    expect(formatTime(-5)).toBe("0:00");
  });

  it("has a caption for every state", () => {
    expect(CAPTIONS.start).toBe("Click Zarkey in the toolbar.");
    expect(CAPTIONS.requested).toBe("Tap the same number on the phone.");
    expect(CAPTIONS.wrong).toBe("Sign-in denied.");
    expect(CAPTIONS.match).toBe("Confirm with your fingerprint.");
    expect(CAPTIONS.done).toBe("Signed in.");
    expect(CAPTIONS.expired).toBe("The request expired.");
  });

  it("marks the progress of the four steps", () => {
    const flags = (s: Parameters<typeof stepsFor>[0]): string =>
      stepsFor(s)
        .map((v) => (v.fail ? "F" : v.done ? "D" : v.current ? "C" : "-"))
        .join("");
    expect(flags("start")).toBe("C---");
    expect(flags("requested")).toBe("DC--");
    expect(flags("match")).toBe("DDC-");
    expect(flags("done")).toBe("DDDD");
    expect(flags("wrong")).toBe("DF--");
    expect(flags("expired")).toBe("DF--");
    expect(stepsFor("done")[3]?.current).toBe(true);
  });
});
