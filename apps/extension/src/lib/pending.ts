// Logins waiting to be saved to the phone. They hold passwords, so they are kept
// in chrome.storage.session only: in memory, never on disk, never logged.

const KEY = "pendingLogins";
const MAX_USERNAME_LENGTH = 256;

export interface PendingLogin {
  id: string;
  tabId: number;
  origin: string;
  /** Empty when the page had none. */
  username: string;
  password: string;
  /**
   * Where the password came from. A generated one stays until saved or
   * discarded; a typed one is for the card on the page only, and expires.
   */
  source: "generated" | "typed";
  /** Epoch milliseconds. */
  time: number;
  /** A typed one: when it is dropped (epoch milliseconds). */
  expires?: number;
}

/** What the popup may see of one: never the password. */
export type PendingSummary = Pick<PendingLogin, "id" | "origin" | "username">;

/** Writes that read first run one at a time. */
let chain: Promise<unknown> = Promise.resolve();
function serial<T>(fn: () => Promise<T>): Promise<T> {
  const run = chain.then(fn);
  chain = run.catch(() => {});
  return run;
}

async function readStored(): Promise<PendingLogin[]> {
  const stored = await chrome.storage.session.get(KEY);
  return (stored[KEY] as PendingLogin[] | undefined) ?? [];
}

/** An expired one is gone, also before anything has removed it. */
function live(list: PendingLogin[]): PendingLogin[] {
  const now = Date.now();
  return list.filter((p) => p.expires === undefined || p.expires > now);
}

async function read(): Promise<PendingLogin[]> {
  return live(await readStored());
}

/** The toolbar badge shows how many generated passwords wait. */
async function badge(list: PendingLogin[]): Promise<void> {
  const count = list.filter((p) => p.source === "generated").length;
  try {
    await chrome.action.setBadgeText({ text: count ? String(count) : "" });
    if (count) {
      await chrome.action.setBadgeBackgroundColor({ color: "#1f9a55" });
    }
  } catch {
    // the badge is best effort
  }
}

async function write(list: PendingLogin[]): Promise<void> {
  if (list.length === 0) {
    await chrome.storage.session.remove(KEY);
  } else {
    await chrome.storage.session.set({ [KEY]: list });
  }
  await badge(list);
}

/** Oldest first. */
export function listPending(): Promise<PendingLogin[]> {
  return serial(read);
}

export function getPending(id: string): Promise<PendingLogin | null> {
  return serial(async () => (await read()).find((p) => p.id === id) ?? null);
}

export function addPending(
  login: Omit<PendingLogin, "id" | "time">,
): Promise<PendingLogin> {
  return serial(async () => {
    const added: PendingLogin = {
      ...login,
      username: login.username.slice(0, MAX_USERNAME_LENGTH),
      id: crypto.randomUUID(),
      time: Date.now(),
    };
    await write([...(await read()), added]);
    return added;
  });
}

/** Removes every login the test matches. */
function removeWhere(match: (p: PendingLogin) => boolean): Promise<void> {
  return serial(async () => {
    const list = await readStored();
    const next = live(list).filter((p) => !match(p));
    if (next.length !== list.length) {
      await write(next);
    }
  });
}

export function removePending(id: string): Promise<void> {
  return removeWhere((p) => p.id === id);
}

/** Drops typed logins (of one tab, or all), except the one whose request waits. */
export function removeTyped(
  tabId: number | null,
  keepId?: string,
): Promise<void> {
  return removeWhere(
    (p) =>
      p.source === "typed" &&
      (tabId === null || p.tabId === tabId) &&
      p.id !== keepId,
  );
}

/** Removes what has expired. Returns when the next one does, or null. */
export async function sweepPending(): Promise<number | null> {
  await removeWhere(() => false);
  const times = (await listPending()).flatMap((p) => p.expires ?? []);
  return times.length ? Math.min(...times) : null;
}

/** Moves the end of a typed login; a generated one never gets one. */
export function setPendingExpiry(id: string, expires: number): Promise<void> {
  return serial(async () => {
    const list = await read();
    if (list.some((p) => p.id === id && p.source === "typed")) {
      await write(list.map((p) => (p.id === id ? { ...p, expires } : p)));
    }
  });
}

/** Writes only on a change, so a popup watching storage is not woken for nothing. */
export function setPendingUsername(
  id: string,
  username: string,
): Promise<void> {
  return serial(async () => {
    const cut = username.slice(0, MAX_USERNAME_LENGTH);
    const list = await read();
    if (list.some((p) => p.id === id && p.username !== cut)) {
      await write(list.map((p) => (p.id === id ? { ...p, username: cut } : p)));
    }
  });
}

/** Sets the badge from what is stored, for a restarted service worker. */
export function refreshBadge(): Promise<void> {
  return serial(async () => badge(await read()));
}
