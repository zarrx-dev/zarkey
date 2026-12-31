import {
  createPairingOffer,
  type Envelope,
  type ExtensionPairingState,
  extensionCompletePairing,
  extensionOpenAnswer,
  extensionOpenProgress,
  matchNumber,
  newRequest,
} from "@zarkey/protocol";
import { detectBrowserName, detectClientInfo } from "./browser-name.ts";
import {
  HELD_PASSWORD_LIFETIME_MS,
  IS_DEV,
  REQUEST_LIFETIME_MS,
} from "./config.ts";
import { hiddenList, showOn } from "./drop-settings.ts";
import {
  scanCodeForm,
  scanFocusedBox,
  scanIdentifierForm,
  scanLoginForm,
  scanSignupForm,
} from "./fill.ts";
import { rememberFilled } from "./filled-logins.ts";
import type { PageProbe, View } from "./messages.ts";
import {
  clearEndAlarm,
  isGone,
  pairingCompleted,
  refreshPairing,
  setForgetHook,
} from "./pairing-life.ts";
import {
  addPending,
  getPending,
  listPending,
  refreshBadge,
  removePending,
  setPendingUsername,
} from "./pending.ts";
import {
  deleteJson,
  openWait,
  postJson,
  RelayHttpError,
  type Wait,
} from "./relay.ts";
import { getRelayUrl } from "./relay-setting.ts";
import { neverList, offerOn } from "./save-settings.ts";
import {
  addPairing,
  displayName,
  getBook,
  getCurrentPairing,
  getPairing,
  getState,
  isOneShot,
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
/** A pairing being started, before the state is "pairing". */
let pairingStarting = false;

/** A request still being sent: what it is for. */
let posting: { tabId?: number; itemId?: string } | null = null;

function stop(): void {
  generation += 1;
  active?.close();
  active = null;
  posting = null;
  pairingQr = null;
  pairingStarting = false;
}

/** The pending login whose save request is still being sent. */
export function sendingSave(): string | undefined {
  return posting?.itemId;
}

/** Makes stop() abort the request about to be sent. */
function beginSend(owner: { tabId?: number; itemId?: string }): AbortSignal {
  const abort = new AbortController();
  active = { close: () => abort.abort() };
  posting = owner;
  return abort.signal;
}

/** POSTs a new request; returns the failure, if it failed. */
async function sendRequest(
  mine: number,
  pairing: StoredPairing,
  waiting: Waiting,
  body: unknown,
  signal: AbortSignal,
): Promise<{ error: unknown } | undefined> {
  let failure: { error: unknown } | undefined;
  try {
    await postJson(pairing.relayUrl, "/v1/requests", body, signal);
  } catch (error) {
    failure = { error };
  }
  // Stopped, or no reply: it may still have reached the relay. An earlier
  // withdraw can have overtaken it, so this one comes after it has settled.
  if (
    mine !== generation ||
    (failure && !(failure.error instanceof RelayHttpError))
  ) {
    void withdrawRequest(pairing, waiting);
  }
  if (mine === generation) {
    posting = null;
  }
  return failure;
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

/** A save request began or ended; the card on a page follows it. */
export type SaveEvent =
  | {
      kind: "started";
      itemId: string;
      phoneId: string;
      phoneName: string;
      deadline: number;
    }
  | {
      kind: "ended";
      itemId: string;
      outcome: "saved" | "denied" | "noanswer" | "cancelled";
    };

let saveHook: (event: SaveEvent) => Promise<void> = async () => {};

export function setSaveHook(hook: (event: SaveEvent) => Promise<void>): void {
  saveHook = hook;
}

/** Reports the end of a waiting request, when it is a save. */
async function saveEnded(
  state: PopupState,
  outcome: Extract<SaveEvent, { kind: "ended" }>["outcome"],
): Promise<void> {
  if (state.kind === "waiting" && state.itemId !== undefined) {
    await saveHook({ kind: "ended", itemId: state.itemId, outcome });
  }
}

/** Fills the held password into the password field of this tab, once. */
async function fillHeld(
  tabId: number,
  origin: string,
  report = true,
): Promise<boolean> {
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
  // Before filling, since a page may submit as soon as it is filled.
  await rememberFilled(tabId, origin, password);
  const [result] = await chrome.scripting.executeScript({
    target: { tabId },
    func: scanLoginForm,
    args: [{ password }],
  });
  if (!result?.result?.passwordFilled) {
    return false;
  }
  dropHeld();
  if (report) {
    await setState({ kind: "filled", origin, username, tabId });
  }
  return true;
}

/**
 * The held password, for a dropdown opened on the next page: filled where
 * probe() would fill it. The popup's state is left alone.
 */
export async function fillHeldPassword(
  tabId: number,
  origin: string,
): Promise<boolean> {
  if (held?.tabId !== tabId || held.origin !== origin) {
    return false;
  }
  try {
    if (!(await tabOn(tabId, origin))) {
      return false;
    }
    const [signup] = await chrome.scripting.executeScript({
      target: { tabId },
      func: scanSignupForm,
      args: [null],
    });
    if (signup?.result?.isSignup) {
      return false;
    }
    const [login] = await chrome.scripting.executeScript({
      target: { tabId },
      func: scanLoginForm,
      args: [null],
    });
    return (
      login?.result?.hasPassword === true &&
      (await fillHeld(tabId, origin, false))
    );
  } catch {
    return false;
  }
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

/**
 * A page that asked through its dropdown. The tab and origin are the browser's,
 * never the page's word.
 */
export interface FillTarget {
  tabId: number;
  origin: string;
  phoneId?: string;
}

/** The tab, only while it is still on that origin. */
async function tabOn(
  tabId: number,
  origin: string,
): Promise<chrome.tabs.Tab | undefined> {
  try {
    const tab = await chrome.tabs.get(tabId);
    return httpOrigin(tab.url) === origin ? tab : undefined;
  } catch {
    return undefined;
  }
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
      await trackUsername(tab.id, origin);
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

/** The generated passwords waiting from this tab and site. */
async function generatedOn(tabId: number, origin: string) {
  return (await listPending()).filter(
    (p) => p.source === "generated" && p.tabId === tabId && p.origin === origin,
  );
}

/** While the sign-up form still holds a generated password, its username follows what is typed. */
async function trackUsername(tabId: number, origin: string): Promise<void> {
  const items = await generatedOn(tabId, origin);
  if (items.length === 0) {
    return;
  }
  const [scan] = await chrome.scripting.executeScript({
    target: { tabId },
    func: scanSignupForm,
    args: [null, items.map((p) => p.password)],
  });
  const item = items[scan?.result?.held ?? -1];
  if (item && scan?.result?.username) {
    await setPendingUsername(item.id, scan.result.username);
  }
}

/** What became of a generated password; no error when nothing was tried. */
export type UseResult = { filled: boolean; error?: string };

/**
 * Keeps a generated password in "Not saved yet", then fills it into the sign-up
 * or new-password page. The one the field held before is replaced; any other
 * stays, since it may already have been submitted. With a target, how it went
 * is returned to the page's dropdown and the popup's state is left alone.
 */
export async function usePassword(
  password: string,
  target?: FillTarget,
): Promise<UseResult> {
  const tab = target
    ? await tabOn(target.tabId, target.origin)
    : await targetTab();
  if (!password || (await getState()).kind === "waiting") {
    return { filled: false };
  }
  const report = async (state: PopupState): Promise<void> => {
    if (!target) {
      await setState(state);
    }
  };
  const origin = httpOrigin(tab?.url);
  if (tab?.id === undefined || !origin) {
    const message = "No page to fill.";
    await report({ kind: "error", message });
    return { filled: false, error: message };
  }
  const tabId = tab.id;
  const message = "No new-password field on this page.";
  const failed: PopupState = { kind: "error", message, tabId };
  const earlier = await generatedOn(tabId, origin);
  let username: string;
  let replaced: string | undefined;
  try {
    const [scan] = await chrome.scripting.executeScript({
      target: { tabId },
      func: scanSignupForm,
      args: [null, earlier.map((p) => p.password)],
    });
    username = scan?.result?.username ?? "";
    replaced = earlier[scan?.result?.held ?? -1]?.id;
  } catch {
    await report(failed);
    return { filled: false, error: message };
  }
  const item = await addPending({
    tabId,
    origin,
    username,
    password,
    source: "generated",
  });
  let filled = false;
  try {
    const [result] = await chrome.scripting.executeScript({
      target: { tabId },
      func: scanSignupForm,
      args: [{ username: "", password }],
    });
    filled = result?.result?.passwordFilled === true;
  } catch {
    filled = false;
  }
  if (!filled) {
    await removePending(item.id);
    await report(failed);
    return { filled: false, error: message };
  }
  if (replaced) {
    await removePending(replaced);
  }
  await report({ kind: "filled", origin, generated: true, tabId });
  return { filled: true };
}

/** The password of a pending login, for the popup's Copy. */
export async function pendingPassword(
  id: string,
): Promise<{ password: string } | null> {
  const item = await getPending(id);
  // A typed login is never in the popup's list, so it is never copied.
  return item?.source === "generated" ? { password: item.password } : null;
}

export async function discard(id: string): Promise<void> {
  await removePending(id);
}

export async function view(): Promise<View> {
  const [state, book, tab, pending] = await Promise.all([
    getState(),
    getBook(),
    targetTab(),
    listPending(),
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
  } else if (isOneShot(state)) {
    // A one-shot result: shown once, then the stored state is idle.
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
    pending: pending
      .filter((p) => p.source === "generated")
      .map(({ id, origin, username }) => ({ id, origin, username })),
    offerSave: await offerOn(),
    neverSave: await neverList(),
    showInBoxes: await showOn(),
    hiddenOn: await hiddenList(),
  };
}

/** A tab was closed: its request is cancelled and its result dropped. */
export async function tabClosed(tabId: number): Promise<void> {
  if (held?.tabId === tabId) {
    dropHeld();
  }
  const state = await getState();
  if (posting?.tabId === tabId || ("tabId" in state && state.tabId === tabId)) {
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
  pairingStarting = true;
  const mine = generation;
  await saveEnded(await getState(), "cancelled");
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
    if (mine === generation) {
      // A later pairing keeps its own marker.
      pairingStarting = false;
    }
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
  if (mine !== generation || message.type === "progress") {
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
  owner: { tabId?: number; itemId?: string } = {},
): Promise<void> {
  if (mine !== generation) {
    return;
  }
  stop();
  await setState({ kind: "error", message, ...owner });
}

/**
 * Asks the phone for a login or a code. With a target it is a dropdown's
 * request: it starts only when nothing else is under way, and a failure is
 * returned instead of becoming the popup's state.
 */
export async function startFill(
  want: "login" | "code" = "login",
  target?: FillTarget,
): Promise<string | undefined> {
  const before = generation;
  const tab = target
    ? await tabOn(target.tabId, target.origin)
    : await targetTab();
  const current = await getState();
  if (target) {
    if (current.kind === "waiting" || current.kind === "pairing") {
      return;
    }
    if (
      target.phoneId !== undefined &&
      !(await setCurrentPairing(target.phoneId))
    ) {
      // Unpaired since the dropdown listed it: no other phone is asked unseen.
      return;
    }
    // Checked right before stop(), so a second click or the popup wins.
    if (generation !== before || active || pairingStarting) {
      return;
    }
  } else if (current.kind === "waiting" && current.tabId !== tab?.id) {
    // One request at a time: leave the one waiting in another tab alone.
    return;
  }
  stop();
  dropHeld();
  const mine = generation;
  const pairing = target?.phoneId
    ? await getPairing(target.phoneId)
    : (await getBook()).current;
  const origin = httpOrigin(tab?.url);
  const refuse = async (message: string): Promise<string | undefined> => {
    if (target) {
      return message;
    }
    await setState({ kind: "error", message });
    return;
  };
  if (!pairing) {
    return refuse("Pair with your phone first.");
  }
  if (tab?.id === undefined || !origin) {
    return refuse("No page to fill.");
  }
  const { q, body } = newRequest(pairing.record, {
    origin,
    kind: want,
    client: detectClientInfo(),
  });
  if (mine !== generation) {
    return;
  }
  const request: Waiting = {
    kind: "waiting",
    q,
    tabId: tab.id,
    origin,
    number: matchNumber(pairing.record.pairKey, q),
    phoneId: pairing.id,
    phoneName: displayName(pairing),
    want,
    deadline: 0,
    ...(target ? { box: true } : {}),
  };
  const failure = await sendRequest(
    mine,
    pairing,
    request,
    body,
    beginSend({ tabId: tab.id }),
  );
  if (failure) {
    const message = await relayFailure(pairing, failure.error);
    if (!target) {
      await fail(mine, message, { tabId: tab.id });
    } else if (mine === generation) {
      stop();
      return message;
    }
    return;
  }
  if (mine !== generation) {
    return;
  }
  const waiting = { ...request, deadline: Date.now() + REQUEST_LIFETIME_MS };
  await setState(waiting);
  if (mine === generation) {
    listen(mine, pairing, waiting);
  }
}

/**
 * Sends a pending login to be saved, to `phoneId` or else the current phone.
 * It needs no page: the request belongs to no tab and shows on all of them.
 */
export async function startSave(id: string, phoneId?: string): Promise<void> {
  const { kind } = await getState();
  // One request at a time, and an open pairing wins.
  if (kind === "waiting" || kind === "pairing" || pairingStarting) {
    return;
  }
  stop();
  const mine = generation;
  const signal = beginSend({ itemId: id });
  const [pairing, item] = await Promise.all([
    phoneId ? getPairing(phoneId) : getCurrentPairing(),
    getPending(id),
  ]);
  if (mine !== generation) {
    // Cancelled, or a second click took over.
    return;
  }
  // A chosen phone that is gone: nothing goes to another one instead.
  if (!item || (phoneId && !pairing)) {
    stop();
    await setState({ kind: "idle" });
    return;
  }
  if (!pairing) {
    await fail(mine, "Pair with your phone first.", { itemId: id });
    return;
  }
  const { q, body } = newRequest(pairing.record, {
    origin: item.origin,
    kind: "save",
    password: item.password,
    client: detectClientInfo(),
    ...(item.username ? { username: item.username } : {}),
  });
  const request: Waiting = {
    kind: "waiting",
    q,
    origin: item.origin,
    number: matchNumber(pairing.record.pairKey, q),
    phoneId: pairing.id,
    phoneName: displayName(pairing),
    want: "save",
    itemId: id,
    username: item.username,
    deadline: Date.now() + REQUEST_LIFETIME_MS,
  };
  // Shown before the relay replies, so that Cancel works meanwhile.
  const show = (waiting: Waiting) =>
    Promise.all([
      setState(waiting),
      saveHook({
        kind: "started",
        itemId: id,
        phoneId: waiting.phoneId,
        phoneName: waiting.phoneName,
        deadline: waiting.deadline,
      }),
    ]);
  await show(request);
  const failure =
    mine === generation
      ? await sendRequest(mine, pairing, request, body, signal)
      : undefined;
  if (mine !== generation) {
    // Whatever stopped it ends the save; the caller must not see it waiting.
    await cancelling;
    return;
  }
  if (failure) {
    await saveNotSent(id, pairing, failure.error);
    return;
  }
  // The phone's time starts when the request arrives.
  const waiting = { ...request, deadline: Date.now() + REQUEST_LIFETIME_MS };
  await show(waiting);
  if (mine === generation) {
    listen(mine, pairing, waiting);
  }
}

async function saveNotSent(
  itemId: string,
  pairing: StoredPairing,
  error: unknown,
): Promise<void> {
  stop();
  const mine = generation;
  const state: PopupState = {
    kind: "error",
    message: describe(error),
    itemId,
  };
  // Out of "waiting" first: forgetting a gone pairing would cancel a waiting save.
  await setState(state);
  await saveHook({ kind: "ended", itemId, outcome: "noanswer" });
  await relayFailure(pairing, error);
  // Forgetting the last phone resets the state.
  if (isGone(error) && mine === generation) {
    await setState(state);
  }
}

type Waiting = Extract<PopupState, { kind: "waiting" }>;

/** What a waiting request's result belongs to: a fill to its tab, a save to its item. */
function ownerOf({
  tabId,
  itemId,
}: Waiting): { tabId?: number } | { itemId: string } {
  return itemId === undefined ? { tabId } : { itemId };
}

function timedOut(waiting: Waiting): PopupState {
  const { origin, want } = waiting;
  return { kind: "timeout", origin, want, ...ownerOf(waiting) };
}

function failed(waiting: Waiting, message: string): PopupState {
  return { kind: "error", message, ...ownerOf(waiting) };
}

/** The phone says the right number was tapped. It only changes what the popup shows. */
async function handleProgress(
  mine: number,
  pairing: StoredPairing,
  q: string,
  env: Envelope,
): Promise<void> {
  try {
    extensionOpenProgress(pairing.record, q, env);
  } catch {
    return;
  }
  const state = await getState();
  // Checked right before the write, so a result that came meanwhile is kept.
  if (mine !== generation || state.kind !== "waiting" || state.q !== q) {
    return;
  }
  await setState({ ...state, matched: true });
}

function listen(mine: number, pairing: StoredPairing, waiting: Waiting): void {
  const { q, deadline } = waiting;
  const timer = setTimeout(
    () => {
      void finish(mine, timedOut(waiting));
    },
    Math.max(0, deadline - Date.now()),
  );
  const rid = encodeURIComponent(pairing.record.rid);
  const token = encodeURIComponent(pairing.record.t);
  const wait: Wait = openWait(
    pairing.relayUrl,
    `/v1/requests/${q}/wait?rid=${rid}&token=${token}`,
    (message) => {
      if (message.type === "progress") {
        void handleProgress(mine, pairing, q, message.env as Envelope);
      } else if (message.type === "answer") {
        void handleAnswer(mine, pairing, waiting, message.env as Envelope);
      } else if (message.type === "timeout") {
        void finish(mine, timedOut(waiting));
      } else {
        void finish(mine, failed(waiting, "The request was refused."));
      }
    },
    () => {
      void finish(
        mine,
        failed(waiting, "The connection to the relay was lost."),
      );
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
  await saveEnded(
    previous,
    next.kind === "saved" || next.kind === "denied" ? next.kind : "noanswer",
  );
  await setState(next);
  if (previous.kind === "waiting") {
    // The request is over: ask the relay if the phone changed the end time.
    void refreshPairing(previous.phoneId);
  }
}

async function handleAnswer(
  mine: number,
  pairing: StoredPairing,
  waiting: Waiting,
  env: Envelope,
): Promise<void> {
  const { q, origin, tabId, itemId } = waiting;
  const unusable = failed(waiting, "The answer could not be used.");
  // The password exists only in this variable, only until the page is filled.
  let answer: ReturnType<typeof extensionOpenAnswer> | undefined;
  try {
    answer = extensionOpenAnswer(pairing.record, q, env);
    if (answer.status === "denied") {
      await finish(mine, { kind: "denied", origin, ...ownerOf(waiting) });
      return;
    }
    if (itemId !== undefined) {
      // A save: no page is needed, and nothing is ever filled.
      if (answer.status !== "saved") {
        await finish(mine, unusable);
        return;
      }
      await removePending(itemId);
      await finish(mine, {
        kind: "saved",
        origin,
        username: waiting.username ?? "",
      });
      return;
    }
    if (tabId === undefined) {
      await finish(mine, unusable);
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
    if (answer.status === "saved" || answer.status === "created") {
      await finish(mine, unusable);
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
      // A box for a password or a code would have the code offered for saving.
      // Before filling, since a page may submit as soon as it is filled.
      await rememberFilled(tabId, origin, answer.code);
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
    await rememberFilled(tabId, origin, answer.password);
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
        // Without a username there was nothing to put on a username-first page.
        message: username
          ? "No login form on this page."
          : "No password box on this page.",
        tabId,
      });
    }
  } catch {
    await finish(mine, unusable);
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

/** Settles once a Cancel has reported the end of its request. */
let cancelling: Promise<unknown> = Promise.resolve();

export function cancel(): Promise<void> {
  const done = endRequest();
  cancelling = done.catch(() => {});
  return done;
}

async function endRequest(): Promise<void> {
  // First, so that nothing being sent writes after the state is read.
  stop();
  const state = await getState();
  const pairing =
    state.kind === "waiting" ? await getPairing(state.phoneId) : null;
  await saveEnded(state, "cancelled");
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
  const pairing = await removePairing(id);
  // Read after, so a save that had already picked this phone is seen.
  const state = await getState();
  if (!pairing) {
    return null;
  }
  await clearEndAlarm(id);
  dropHeld();
  const waitingForIt = state.kind === "waiting" && state.phoneId === id;
  if (waitingForIt) {
    stop();
    await saveEnded(state, "cancelled");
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
  await refreshBadge();
  const state = await getState();
  const pairing =
    state.kind === "waiting" ? await getPairing(state.phoneId) : null;
  if (state.kind === "pairing") {
    await setState({ kind: "idle" });
  } else if (state.kind === "waiting" && !active) {
    if (!pairing || Date.now() >= state.deadline) {
      await saveEnded(state, "noanswer");
      await setState(timedOut(state));
    } else {
      listen(generation, pairing, state);
    }
  }
}
