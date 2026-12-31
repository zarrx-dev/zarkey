import type { ExtensionPairingRecord } from "@zarkey/protocol";

/** What the popup shows. Never holds a password, key or token. */
export type PopupState =
  | { kind: "idle" }
  | { kind: "pairing"; code: string }
  | {
      kind: "waiting";
      q: string;
      /** The tab a fill was asked from. A save belongs to no tab. */
      tabId?: number;
      origin: string;
      number: number;
      /** The phone that was asked, kept even if the current phone changes meanwhile. */
      phoneId: string;
      /** Its display name when asked; the view shows the live name. */
      phoneName: string;
      /** What was asked for; a state saved before codes existed has none and means a login. */
      want?: "login" | "code" | "save";
      /** The right number was tapped on the phone. For display only. */
      matched?: boolean;
      /** Started from the dropdown in a page's login box, where it also ends. */
      box?: boolean;
      /** A save: the pending login being saved, and the username sent with it. */
      itemId?: string;
      username?: string;
      /** Epoch milliseconds when the request expires. */
      deadline: number;
    }
  /** A login fill carries the username; a code fill has `code` set and no username. */
  | {
      kind: "filled";
      origin: string;
      username?: string;
      code?: boolean;
      /** A generated password was filled into a sign-up or new-password page. */
      generated?: boolean;
      /** Only the username or email was filled; the password waits for the next page. */
      identifier?: "email" | "username";
      tabId: number;
    }
  /** The phone saved a pending login; `username` may be empty. */
  | { kind: "saved"; origin: string; username: string }
  /** `itemId` is set on how a save ended; a fill's result has `tabId` instead. */
  | { kind: "denied"; origin: string; tabId?: number; itemId?: string }
  | {
      kind: "timeout";
      origin: string;
      tabId?: number;
      itemId?: string;
      want?: "login" | "code" | "save";
    }
  /** tabId is set when the error belongs to the tab a request was made from. */
  | { kind: "error"; message: string; tabId?: number; itemId?: string };

/** A result shown once, after which the stored state is idle: a fill, or the end of a save. */
export function isOneShot(state: PopupState): boolean {
  if (state.kind === "filled" || state.kind === "saved") {
    return true;
  }
  return (
    state.kind !== "waiting" && "itemId" in state && state.itemId !== undefined
  );
}

/** One paired phone. Holds the pairing secrets, so it never leaves chrome.storage.local. */
export interface StoredPairing {
  /** Stable local id: the pairing's rid. */
  id: string;
  relayUrl: string;
  record: ExtensionPairingRecord;
  /** The phone's name as it was paired. */
  name: string;
  /** A name chosen on this browser only; never sent anywhere. */
  customName?: string;
  /** Epoch milliseconds. */
  pairedAt: number;
  /** When the relay says the pairing ends (epoch milliseconds, null = never); absent = not known yet. */
  expiresAt?: number | null;
}

export const MAX_NAME_LENGTH = 40;

/** The name to show for a phone. */
export function displayName(pairing: { name: string; customName?: string }) {
  return pairing.customName ?? pairing.name;
}

/** A rename, trimmed; null when it is empty or too long. */
export function cleanName(raw: string): string | null {
  const name = raw.trim();
  return name.length > 0 && name.length <= MAX_NAME_LENGTH ? name : null;
}

const STATE_KEY = "state";
export const PAIRINGS_KEY = "pairings";
export const CURRENT_KEY = "currentPhoneId";
/** The single pairing of earlier versions. */
const LEGACY_KEY = "pairing";

export async function getState(): Promise<PopupState> {
  const stored = await chrome.storage.session.get(STATE_KEY);
  return (stored[STATE_KEY] as PopupState | undefined) ?? { kind: "idle" };
}

export async function setState(state: PopupState): Promise<void> {
  await chrome.storage.session.set({ [STATE_KEY]: state });
}

interface Book {
  list: StoredPairing[];
  currentId: string | null;
}

/** Storage writes that read first run one at a time. */
let chain: Promise<unknown> = Promise.resolve();
function serial<T>(fn: () => Promise<T>): Promise<T> {
  const run = chain.then(fn);
  chain = run.catch(() => {});
  return run;
}

async function readBook(): Promise<Book> {
  const stored = await chrome.storage.local.get([
    PAIRINGS_KEY,
    CURRENT_KEY,
    LEGACY_KEY,
  ]);
  let list = stored[PAIRINGS_KEY] as StoredPairing[] | undefined;
  let currentId = (stored[CURRENT_KEY] as string | undefined) ?? null;
  const legacy = stored[LEGACY_KEY] as
    | { relayUrl: string; record: ExtensionPairingRecord }
    | undefined;
  if (legacy) {
    // Earlier versions kept one pairing: it becomes the only phone, and the current one.
    if (!list) {
      const record = legacy.record;
      list = [
        {
          id: record.rid,
          relayUrl: legacy.relayUrl,
          record,
          name: record.deviceName,
          pairedAt: Date.now(),
        },
      ];
      currentId = record.rid;
      await chrome.storage.local.set({
        [PAIRINGS_KEY]: list,
        [CURRENT_KEY]: currentId,
      });
    }
    await chrome.storage.local.remove(LEGACY_KEY);
  }
  return { list: list ?? [], currentId };
}

async function writeBook(book: Book): Promise<void> {
  if (book.list.length === 0) {
    await chrome.storage.local.remove([PAIRINGS_KEY, CURRENT_KEY]);
    return;
  }
  await chrome.storage.local.set({
    [PAIRINGS_KEY]: book.list,
    [CURRENT_KEY]: book.currentId,
  });
}

function resolveCurrent(book: Book): StoredPairing | null {
  return (
    book.list.find((p) => p.id === book.currentId) ??
    [...book.list].sort((a, b) => b.pairedAt - a.pairedAt)[0] ??
    null
  );
}

/** All paired phones, oldest first. Converts a pairing of an earlier version on first use. */
export function getPairings(): Promise<StoredPairing[]> {
  return serial(async () => (await readBook()).list);
}

/** All phones and the current one, read together. */
export function getBook(): Promise<{
  list: StoredPairing[];
  current: StoredPairing | null;
}> {
  return serial(async () => {
    const book = await readBook();
    return { list: book.list, current: resolveCurrent(book) };
  });
}

export function getPairing(id: string): Promise<StoredPairing | null> {
  return serial(
    async () => (await readBook()).list.find((p) => p.id === id) ?? null,
  );
}

/** The phone Fill asks. */
export function getCurrentPairing(): Promise<StoredPairing | null> {
  return serial(async () => resolveCurrent(await readBook()));
}

/** Adds a phone (replacing one with the same id) and makes it current. */
export function addPairing(pairing: StoredPairing): Promise<void> {
  return serial(async () => {
    const book = await readBook();
    const list = [...book.list.filter((p) => p.id !== pairing.id), pairing];
    await writeBook({ list, currentId: pairing.id });
  });
}

export function setCurrentPairing(id: string): Promise<boolean> {
  return serial(async () => {
    const book = await readBook();
    if (!book.list.some((p) => p.id === id)) {
      return false;
    }
    await writeBook({ list: book.list, currentId: id });
    return true;
  });
}

/** Sets or clears (name equal to the paired name) the custom name. False if the name is invalid or the phone is gone. */
export function renamePairing(id: string, raw: string): Promise<boolean> {
  return serial(async () => {
    const name = cleanName(raw);
    const book = await readBook();
    const target = book.list.find((p) => p.id === id);
    if (name === null || !target) {
      return false;
    }
    const { customName: _old, ...rest } = target;
    const next: StoredPairing =
      name === target.name ? rest : { ...rest, customName: name };
    await writeBook({
      list: book.list.map((p) => (p.id === id ? next : p)),
      currentId: book.currentId,
    });
    return true;
  });
}

/** Stores the end time last seen from the relay. False if the phone is gone. */
export function setPairingExpiry(
  id: string,
  expiresAt: number | null,
): Promise<boolean> {
  return serial(async () => {
    const book = await readBook();
    if (!book.list.some((p) => p.id === id)) {
      return false;
    }
    await writeBook({
      list: book.list.map((p) => (p.id === id ? { ...p, expiresAt } : p)),
      currentId: book.currentId,
    });
    return true;
  });
}

/** Removes one phone. If it was current, the most recently paired of the rest becomes current. */
export function removePairing(id: string): Promise<StoredPairing | null> {
  return serial(async () => {
    const book = await readBook();
    const removed = book.list.find((p) => p.id === id) ?? null;
    if (!removed) {
      return null;
    }
    const list = book.list.filter((p) => p.id !== id);
    const next = resolveCurrent({
      list,
      currentId: book.currentId === id ? null : book.currentId,
    });
    await writeBook({ list, currentId: next?.id ?? null });
    return removed;
  });
}
