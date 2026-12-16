import {
  createPairingOffer,
  type Envelope,
  type ExtensionPairingState,
  extensionCompletePairing,
  extensionOpenAnswer,
  matchNumber,
  newRequest,
} from "@zarkey/protocol";
import { detectBrowserName, detectClientInfo } from "./browser-name.ts";
import {
  HELD_PASSWORD_LIFETIME_MS,
  IS_DEV,
  REQUEST_LIFETIME_MS,
} from "./config.ts";
import {
  scanCodeForm,
  scanFocusedBox,
  scanIdentifierForm,
  scanLoginForm,
  scanSignupForm,
} from "./fill.ts";
import type { PageProbe, View } from "./messages.ts";
import {
  clearEndAlarm,
  isGone,
  pairingCompleted,
  refreshPairing,
  setForgetHook,
} from "./pairing-life.ts";
import {
  deleteJson,
  openWait,
  postJson,
  RelayHttpError,
  type Wait,
} from "./relay.ts";
import { getRelayUrl } from "./relay-setting.ts";
import {
  addPairing,
  displayName,
  getBook,
  getPairing,
  getState,
  type PopupState,
  removePairing,
  renamePairing,
  type StoredPairing,
  setCurrentPairing,
  setState,
} from "./state.ts";

/** Everything the service worker keeps in memory. Nothing here is a secret except the pairing offer. */
let active: { close(): void } | null = null;
let generation = 0;
let pairingQr: string | null = null;

function stop(): void {
  generation += 1;
  active?.close();
  active = null;
  pairingQr = null;
}

/**
 * The password of a login answered on a page that only asked for the username
 * or email. Memory only, never storage and never logged: used once on the next
 * page of the same tab and origin, and dropped after two minutes.
 */
let held: {
  tabId: number;
  origin: string;
  username: string;
  password: string;
  at: number;
} | null = null;
let heldTimer: ReturnType<typeof setTimeout> | undefined;

let heldChangeHook: () => void = () => {};

/** Called whenever the held password is dropped (used, expired, or cleared). */
export function setHeldChangeHook(hook: () => void): void {
  heldChangeHook = hook;
}

function dropHeld(): void {
  clearTimeout(heldTimer);
  heldTimer = undefined;
  held = null;
  heldChangeHook();
}

function holdPassword(
  tabId: number,
  origin: string,
  username: string,
  password: string,
): void {
  dropHeld();
  held = { tabId, origin, username, password, at: Date.now() };
  heldTimer = setTimeout(dropHeld, HELD_PASSWORD_LIFETIME_MS);
}

/** True while a password is held for the next page. */
export function hasHeldPassword(): boolean {
  return held !== null;
}

/** Fills the held password into the password field of this tab, once. */
async function fillHeld(tabId: number, origin: string): Promise<boolean> {
  if (!held) {
    return false;
  }
  if (Date.now() - held.at >= HELD_PASSWORD_LIFETIME_MS) {
    dropHeld();
    return false;
  }
  if (held.tabId !== tabId || held.origin !== origin) {
    return false;
  }
  const { username, password } = held;
  const [result] = await chrome.scripting.executeScript({
    target: { tabId },
    func: scanLoginForm,
    args: [{ password }],
  });
  if (!result?.result?.passwordFilled) {
    return false;
  }
  dropHeld();
  await setState({ kind: "filled", origin, username, tabId });
  return true;
}

function httpOrigin(url: string | undefined): string | null {
  if (!url) {
    return null;
  }
  try {
    const u = new URL(url);
    return u.protocol === "http:" || u.protocol === "https:" ? u.origin : null;
  } catch {
    return null;
  }
}

function describe(error: unknown): string {
  if (error instanceof RelayHttpError) {
    if (error.status === 429) {
      return "Too many requests. Try again later.";
    }
    if (error.status === 410) {
      return "This pairing has ended. Pair again.";
    }
    if (error.status === 401) {
      return "This pairing was removed. Pair again.";
    }
  }
  return "Could not reach the relay.";
}

/** The one place a failed relay call for a stored pairing is handled: an ended or removed pairing is forgotten. */
async function relayFailure(
  pairing: StoredPairing,
  error: unknown,
): Promise<string> {
  if (isGone(error)) {
    await forgetPairing(pairing.id);
  }
  return describe(error);
}

const DEV_ORIGIN_KEY = "devOrigin";

async function targetTab(): Promise<chrome.tabs.Tab | undefined> {
  if (IS_DEV) {
    const stored = await chrome.storage.session.get(DEV_ORIGIN_KEY);
    const origin = stored[DEV_ORIGIN_KEY] as string | undefined;
    if (origin) {
      return (await chrome.tabs.query({ url: `${origin}/*` }))[0];
    }
  }
  return (
    await chrome.tabs.query({ active: true, lastFocusedWindow: true })
  )[0];
}

export async function setDevTarget(origin: string): Promise<void> {
  if (IS_DEV) {
    await chrome.storage.session.set({ [DEV_ORIGIN_KEY]: origin });
  }
}

export async function probe(): Promise<PageProbe> {
  const tab = await targetTab();
  const origin = httpOrigin(tab?.url);
  if (tab?.id === undefined || !origin) {
    return { status: "unsupported" };
  }
  try {
    const [signupResult] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: scanSignupForm,
      args: [null],
    });
    if (signupResult?.result?.isSignup) {
      return { status: "signup", origin };
    }
    const [result] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: scanLoginForm,
      args: [null],
    });
    if (result?.result?.hasPassword) {
      if (await fillHeld(tab.id, origin)) {
        return { status: "filled", origin };
      }
      return { status: "login", origin };
    }
    const [identifierResult] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: scanIdentifierForm,
      args: [null],
    });
    if (identifierResult?.result?.isIdentifierPage) {
      return { status: "identifier", origin };
    }
    const [codeResult] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: scanCodeForm,
      args: [null],
    });
    if (codeResult?.result?.isCodePage) {
      return { status: "code", origin };
    }
    const [boxResult] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: scanFocusedBox,
      args: [null],
    });
    return boxResult?.result?.isBox
      ? { status: "unrecognised-box", origin }
      : { status: "no-login", origin };
  } catch {
    return { status: "no-login", origin };
  }
}

export async function view(): Promise<View> {
  const [state, book, tab] = await Promise.all([
    getState(),
    getBook(),
    targetTab(),
  ]);
  let shown: PopupState = state;
  let busy = false;
  if (
    "tabId" in state &&
    state.tabId !== undefined &&
    state.tabId !== tab?.id
  ) {
    // A request or result that belongs to another tab: this tab shows its own home.
    shown = { kind: "idle" };
    busy = state.kind === "waiting";
  } else if (state.kind === "filled") {
    // "Filled" is a one-shot result: shown once, then the stored state is idle.
    await setState({ kind: "idle" });
  }
  if (shown.kind === "waiting") {
    // The chip follows a rename made while the request waits.
    const { phoneId } = shown;
    const asked = book.list.find((p) => p.id === phoneId);
    if (asked) {
      shown = { ...shown, phoneName: displayName(asked) };
    }
  }
  return {
    state: shown,
    relayUrl: await getRelayUrl(),
    pairedRelayUrl: book.list[0]?.relayUrl ?? null,
    phones: book.list.map((p) => ({ id: p.id, name: displayName(p) })),
    currentPhoneId: book.current?.id ?? null,
    qr: shown.kind === "pairing" ? pairingQr : null,
    busy,
  };
}

/** A tab was closed: its request is cancelled and its result dropped. */
export async function tabClosed(tabId: number): Promise<void> {
  if (held?.tabId === tabId) {
    dropHeld();
  }
  const state = await getState();
  if ("tabId" in state && state.tabId === tabId) {
    await cancel();
  }
}

/** A tab navigated: a result for another page is dropped. A waiting request is checked when it is answered. */
export async function tabNavigated(
  tabId: number,
  url: string | undefined,
): Promise<void> {
  if (held?.tabId === tabId && httpOrigin(url) !== held.origin) {
    dropHeld();
  }
  const state = await getState();
  if (
    !("tabId" in state) ||
    state.tabId !== tabId ||
    state.kind === "waiting"
  ) {
    return;
  }
  if ("origin" in state && httpOrigin(url) === state.origin) {
    return;
  }
  await setState({ kind: "idle" });
}

export async function startPairing(): Promise<void> {
  stop();
  const mine = generation;
  try {
    const relayUrl = await getRelayUrl();
    const offer = createPairingOffer({
      relayUrl,
      browserName: detectBrowserName(),
      client: detectClientInfo(),
    });
    await postJson(relayUrl, "/v1/pair/hello", {
      c: offer.state.c,
      env: offer.hello,
    });
    if (mine !== generation) {
      return;
    }
    pairingQr = offer.qr;
    await setState({ kind: "pairing", code: offer.code });
    active = openWait(
      offer.state.relayUrl,
      `/v1/pair/${offer.state.c}/wait`,
      (message) => {
        void finishPairing(mine, offer.state, message);
      },
      () => {
        void fail(mine, "Pairing was interrupted.");
      },
    );
  } catch (error) {
    await fail(mine, describe(error));
  }
}

async function finishPairing(
  mine: number,
  state: ExtensionPairingState,
  message: Parameters<Parameters<typeof openWait>[2]>[0],
): Promise<void> {
  if (mine !== generation) {
    return;
  }
  if (message.type !== "phone") {
    await fail(mine, "Pairing timed out.");
    return;
  }
  try {
    const record = extensionCompletePairing(state, message.env as Envelope);
    await addPairing({
      id: record.rid,
      relayUrl: state.relayUrl,
      record,
      name: record.deviceName,
      pairedAt: Date.now(),
    });
    stop();
    await setState({ kind: "idle" });
    void pairingCompleted(record.rid);
  } catch {
    await fail(mine, "The phone's answer could not be read.");
  }
}

async function fail(
  mine: number,
  message: string,
  tabId?: number,
): Promise<void> {
  if (mine !== generation) {
    return;
  }
  stop();
  await setState(
    tabId === undefined
      ? { kind: "error", message }
      : { kind: "error", message, tabId },
  );
}

export async function startFill(
  want: "login" | "code" | "signup" = "login",
): Promise<void> {
  const tab = await targetTab();
  const current = await getState();
  if (current.kind === "waiting" && current.tabId !== tab?.id) {
    // One request at a time: leave the one waiting in another tab alone.
    return;
  }
  stop();
  dropHeld();
  const mine = generation;
  const pairing = (await getBook()).current;
  const origin = httpOrigin(tab?.url);
  if (!pairing) {
    await setState({ kind: "error", message: "Pair with your phone first." });
    return;
  }
  if (tab?.id === undefined || !origin) {
    await setState({ kind: "error", message: "No page to fill." });
    return;
  }
  // The username or email already typed on a sign-up page goes to the phone.
  let typed = "";
  if (want === "signup") {
    try {
      const [scan] = await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        func: scanSignupForm,
        args: [null],
      });
      typed = scan?.result?.username ?? "";
    } catch {
      typed = "";
    }
  }
  const { q, body } = newRequest(pairing.record, {
    origin,
    kind: want,
    client: detectClientInfo(),
    ...(typed ? { username: typed.slice(0, 256) } : {}),
  });
  try {
    await postJson(pairing.relayUrl, "/v1/requests", body);
  } catch (error) {
    await fail(mine, await relayFailure(pairing, error), tab.id);
    return;
  }
  if (mine !== generation) {
    return;
  }
  const waiting: Extract<PopupState, { kind: "waiting" }> = {
    kind: "waiting",
    q,
    tabId: tab.id,
    origin,
    number: matchNumber(pairing.record.pairKey, q),
    phoneId: pairing.id,
    phoneName: displayName(pairing),
    want,
    deadline: Date.now() + REQUEST_LIFETIME_MS,
  };
  await setState(waiting);
  listen(mine, pairing, waiting);
}

function listen(
  mine: number,
  pairing: StoredPairing,
  waiting: Extract<PopupState, { kind: "waiting" }>,
): void {
  const { q, origin, deadline, tabId, want } = waiting;
  const timer = setTimeout(
    () => {
      void finish(mine, { kind: "timeout", origin, tabId, want });
    },
    Math.max(0, deadline - Date.now()),
  );
  const rid = encodeURIComponent(pairing.record.rid);
  const token = encodeURIComponent(pairing.record.t);
  const wait: Wait = openWait(
    pairing.relayUrl,
    `/v1/requests/${q}/wait?rid=${rid}&token=${token}`,
    (message) => {
      if (message.type === "answer") {
        void handleAnswer(mine, pairing, waiting, message.env as Envelope);
      } else if (message.type === "timeout") {
        void finish(mine, { kind: "timeout", origin, tabId, want });
      } else {
        void finish(mine, {
          kind: "error",
          message: "The request was refused.",
          tabId,
        });
      }
    },
    () => {
      void finish(mine, {
        kind: "error",
        message: "The connection to the relay was lost.",
        tabId,
      });
    },
  );
  active = {
    close: () => {
      clearTimeout(timer);
      wait.close();
    },
  };
}

async function finish(mine: number, next: PopupState): Promise<void> {
  if (mine !== generation) {
    return;
  }
  const previous = await getState();
  stop();
  await setState(next);
  if (previous.kind === "waiting") {
    // The request is over: ask the relay if the phone changed the end time.
    void refreshPairing(previous.phoneId);
  }
}

async function handleAnswer(
  mine: number,
  pairing: StoredPairing,
  waiting: Extract<PopupState, { kind: "waiting" }>,
  env: Envelope,
): Promise<void> {
  const { q, origin, tabId } = waiting;
  // The password exists only in this variable, only until the page is filled.
  let answer: ReturnType<typeof extensionOpenAnswer> | undefined;
  try {
    answer = extensionOpenAnswer(pairing.record, q, env);
    if (answer.status === "denied") {
      await finish(mine, { kind: "denied", origin, tabId });
      return;
    }
    const tab = await chrome.tabs.get(tabId);
    if (httpOrigin(tab.url) !== origin) {
      await finish(mine, {
        kind: "error",
        message: "The page changed. Try again.",
        tabId,
      });
      return;
    }
    if (answer.status === "created") {
      if (waiting.want !== "signup") {
        await finish(mine, {
          kind: "error",
          message: "The answer could not be used.",
          tabId,
        });
        return;
      }
      const created = answer.username;
      const [signup] = await chrome.scripting.executeScript({
        target: { tabId },
        func: scanSignupForm,
        args: [{ username: created, password: answer.password }],
      });
      if (signup?.result?.passwordFilled) {
        await finish(mine, {
          kind: "filled",
          origin,
          username: created,
          created: true,
          tabId,
        });
      } else {
        await finish(mine, {
          kind: "error",
          message: "No sign-up form on this page.",
          tabId,
        });
      }
      return;
    }
    if (answer.status === "code") {
      if ((waiting.want ?? "login") !== "code") {
        await finish(mine, {
          kind: "error",
          message: "The answer could not be used.",
          tabId,
        });
        return;
      }
      const [codeResult] = await chrome.scripting.executeScript({
        target: { tabId },
        func: scanCodeForm,
        args: [answer.code],
      });
      let codeFilled = codeResult?.result?.filled === true;
      if (!codeFilled && !codeResult?.result?.isCodePage) {
        // No code field recognised: the box that has the cursor takes it.
        const [box] = await chrome.scripting.executeScript({
          target: { tabId },
          func: scanFocusedBox,
          args: [answer.code],
        });
        codeFilled = box?.result?.filled === true;
      }
      if (codeFilled) {
        await finish(mine, { kind: "filled", origin, code: true, tabId });
      } else {
        await finish(mine, {
          kind: "error",
          message:
            codeResult?.result?.reason === "length"
              ? "The code didn't fit the boxes on this page."
              : "No code field on this page.",
          tabId,
        });
      }
      return;
    }
    if ((waiting.want ?? "login") !== "login") {
      await finish(mine, {
        kind: "error",
        message: "The answer could not be used.",
        tabId,
      });
      return;
    }
    const username = answer.username;
    const [result] = await chrome.scripting.executeScript({
      target: { tabId },
      func: scanLoginForm,
      args: [{ username, password: answer.password }],
    });
    if (result?.result?.passwordFilled) {
      await finish(mine, { kind: "filled", origin, username, tabId });
      return;
    }
    // A page that asks for the username or email first: fill that now and
    // keep the password in memory for the password page.
    const [idResult] = await chrome.scripting.executeScript({
      target: { tabId },
      func: scanIdentifierForm,
      args: [username],
    });
    let identifier: "email" | "username" | null = idResult?.result?.filled
      ? idResult.result.isEmail
        ? "email"
        : "username"
      : null;
    if (!identifier) {
      // Nothing recognised: the box that has the cursor takes the username.
      const [box] = await chrome.scripting.executeScript({
        target: { tabId },
        func: scanFocusedBox,
        args: [username],
      });
      if (box?.result?.filled) {
        identifier = username.includes("@") ? "email" : "username";
      }
    }
    if (identifier) {
      if (mine === generation) {
        holdPassword(tabId, origin, username, answer.password);
      }
      await finish(mine, {
        kind: "filled",
        origin,
        username,
        identifier,
        tabId,
      });
    } else {
      await finish(mine, {
        kind: "error",
        message: "No login form on this page.",
        tabId,
      });
    }
  } catch {
    await finish(mine, {
      kind: "error",
      message: "The answer could not be used.",
      tabId,
    });
  } finally {
    answer = undefined;
  }
}

/** Tells the relay a waiting request is withdrawn, so the phone's notification clears. Best effort. */
function withdrawRequest(
  pairing: StoredPairing | null,
  state: PopupState,
): Promise<void> {
  if (!pairing || state.kind !== "waiting") {
    return Promise.resolve();
  }
  return deleteJson(pairing.relayUrl, "/v1/requests", {
    rid: pairing.record.rid,
    token: pairing.record.t,
    q: state.q,
  }).catch(async (error) => {
    await relayFailure(pairing, error);
  });
}

export async function cancel(): Promise<void> {
  const state = await getState();
  const pairing =
    state.kind === "waiting" ? await getPairing(state.phoneId) : null;
  stop();
  await setState({ kind: "idle" });
  void withdrawRequest(pairing, state);
}

/** Unpairs one phone: its request (if waiting) is cancelled, and the relay is told, best effort. */
export async function unpair(id: string): Promise<void> {
  const removed = await removeLocal(id);
  if (!removed) {
    return;
  }
  const { pairing, waitingForIt, state } = removed;
  // The waiting request is withdrawn first: the pairing's token stops working once it is removed.
  void withdrawRequest(waitingForIt ? pairing : null, state)
    .then(() =>
      deleteJson(pairing.relayUrl, "/v1/pairings", {
        rid: pairing.record.rid,
        token: pairing.record.t,
      }),
    )
    .catch(() => {});
}

/** Removes a phone from this browser and resets the popup if it was being waited on. Never calls the relay. */
async function removeLocal(id: string): Promise<{
  pairing: StoredPairing;
  waitingForIt: boolean;
  state: PopupState;
} | null> {
  const state = await getState();
  const pairing = await removePairing(id);
  if (!pairing) {
    return null;
  }
  await clearEndAlarm(id);
  dropHeld();
  const waitingForIt = state.kind === "waiting" && state.phoneId === id;
  if (waitingForIt) {
    stop();
  }
  if (waitingForIt || (await getBook()).list.length === 0) {
    await setState({ kind: "idle" });
  }
  return { pairing, waitingForIt, state };
}

/** Forgets a phone whose pairing the relay already ended or deleted: local only, no relay call. */
export async function forgetPairing(id: string): Promise<void> {
  await removeLocal(id);
}

setForgetHook(forgetPairing);

/** Makes a phone the one Fill asks. A request already waiting is not touched. */
export async function selectPhone(id: string): Promise<void> {
  await setCurrentPairing(id);
}

/** Renames a phone on this browser only. A request already waiting is not touched. */
export async function renamePhone(id: string, name: string): Promise<boolean> {
  return renamePairing(id, name);
}

/** Called each time the service worker starts: picks an open request back up. */
export async function resume(): Promise<void> {
  await getBook(); // converts a pairing saved by an earlier version
  const state = await getState();
  const pairing =
    state.kind === "waiting" ? await getPairing(state.phoneId) : null;
  if (state.kind === "pairing") {
    await setState({ kind: "idle" });
  } else if (state.kind === "waiting" && !active) {
    if (!pairing || Date.now() >= state.deadline) {
      await setState({
        kind: "timeout",
        origin: state.origin,
        tabId: state.tabId,
        want: state.want,
      });
    } else {
      listen(generation, pairing, state);
    }
  }
}
