// The dropdown in a page's login boxes: what it shows, what its rows do, and how
// the request it started ends. Everything is in session storage, so a restarted
// service worker carries on. A page learns only of a request from its own tab
// and origin.

import {
  cancel,
  fillHeldPassword,
  startFill,
  usePassword,
} from "./controller.ts";
import type {
  DropMessage,
  DropPassword,
  DropReply,
  DropState,
  DropUpdate,
  DropView,
} from "./drop-messages.ts";
import { addHidden, hiddenList, showOn } from "./drop-settings.ts";
import { generatePassword } from "./generator.ts";
import { loadOptions } from "./generator-options.ts";
import {
  displayName,
  getBook,
  getState,
  type PopupState,
  setState,
} from "./state.ts";

/** How long "No answer" and the like stay above the rows. */
export const ENDED_LIFETIME_MS = 120_000;

/** Tab id to origin: the pages that were given a view and may show a dropdown. */
const PAGES_KEY = "dropPages";
/** Tab id to how its last request ended. */
const ENDED_KEY = "dropEnded";

interface Page {
  tabId: number;
  origin: string;
}

type EndedState = Extract<DropState, { kind: "ended" }>;
type Ended = EndedState & { origin: string; expires: number };
type Waiting = Extract<PopupState, { kind: "waiting" }>;

let chain: Promise<unknown> = Promise.resolve();
function serial<T>(fn: () => Promise<T>): Promise<T> {
  const run = chain.then(fn);
  chain = run.catch(() => {});
  return run;
}

async function read<T>(key: string): Promise<Record<string, T>> {
  const stored = await chrome.storage.session.get(key);
  return (stored[key] ?? {}) as Record<string, T>;
}

/** Sets or, with null, removes one tab's entry. Only inside the queue. */
async function put<T>(
  key: string,
  tabId: number,
  value: T | null,
): Promise<void> {
  const all = await read<T>(key);
  if (value === null) {
    if (!(tabId in all)) {
      return;
    }
    delete all[tabId];
  } else {
    all[tabId] = value;
  }
  if (Object.keys(all).length === 0) {
    await chrome.storage.session.remove(key);
  } else {
    await chrome.storage.session.set({ [key]: all });
  }
}

const setPage = (tabId: number, origin: string | null) =>
  serial(() => put(PAGES_KEY, tabId, origin));

function setEnded(
  { tabId, origin }: Page,
  ended: Omit<EndedState, "kind"> | null,
): Promise<void> {
  return serial(() =>
    put<Ended>(
      ENDED_KEY,
      tabId,
      ended && {
        ...ended,
        kind: "ended",
        origin,
        expires: Date.now() + ENDED_LIFETIME_MS,
      },
    ),
  );
}

/** Whether a waiting request is the one this page's dropdown started. */
function startedBy(state: PopupState, { tabId, origin }: Page): boolean {
  return (
    state.kind === "waiting" &&
    state.box === true &&
    state.tabId === tabId &&
    state.origin === origin
  );
}

/** What a page shows; null when it shows nothing. */
async function viewFor(page: Page): Promise<DropView | null> {
  const host = new URL(page.origin).host;
  if (!(await showOn()) || (await hiddenList()).includes(host)) {
    return null;
  }
  const { list, current } = await getBook();
  if (!current) {
    return null;
  }
  const phones = [current, ...list.filter((p) => p.id !== current.id)].map(
    (p) => ({ id: p.id, name: displayName(p) }),
  );
  const state = await getState();
  const mine = startedBy(state, page);
  let shown: DropState = { kind: "menu" };
  if (mine) {
    const waiting = state as Waiting;
    shown = {
      kind: "waiting",
      number: waiting.number,
      phoneName:
        phones.find((p) => p.id === waiting.phoneId)?.name ?? waiting.phoneName,
      want: waiting.want === "code" ? "code" : "login",
      matched: waiting.matched === true,
      deadline: waiting.deadline,
    };
  } else {
    const ended = (await read<Ended>(ENDED_KEY))[page.tabId];
    if (ended?.origin === page.origin && ended.expires > Date.now()) {
      const { origin: _origin, expires: _expires, ...rest } = ended;
      shown = rest;
    }
  }
  return {
    phones,
    state: shown,
    busy: state.kind === "pairing" || (state.kind === "waiting" && !mine),
  };
}

/** A later failure's cleanup: the tab may have a page of another origin by now. */
function removePage({ tabId, origin }: Page): Promise<void> {
  return serial(async () => {
    if ((await read<string>(PAGES_KEY))[tabId] === origin) {
      await put(PAGES_KEY, tabId, null);
    }
  });
}

/**
 * Posts in the queue's order, without waiting for the page: a busy one, or one
 * showing an alert, would hold up every other tab. False when the tab closed or
 * moved to another origin; a page without the script is removed afterwards.
 */
async function send(
  page: Page,
  update: Omit<DropUpdate, "type">,
): Promise<boolean> {
  const { tabId, origin } = page;
  try {
    // Checked right before sending: another site in the tab must get nothing.
    const tab = await chrome.tabs.get(tabId);
    if (!tab.url || new URL(tab.url).origin !== origin) {
      return false;
    }
    const message: DropUpdate = { type: "drop:update", ...update };
    chrome.tabs
      .sendMessage(tabId, message, { frameId: 0 })
      .catch(() => removePage(page))
      // Storage failing here leaves the entry for the next push to try.
      .catch(() => {});
    return true;
  } catch {
    return false;
  }
}

/** Only inside the queue. */
async function pushPages(): Promise<void> {
  for (const [key, origin] of Object.entries(await read<string>(PAGES_KEY))) {
    const page = { tabId: Number(key), origin };
    const view = await viewFor(page);
    if (!(await send(page, { view })) || !view) {
      await put(PAGES_KEY, page.tabId, null);
    }
  }
}

/** Tells every page with a dropdown what it shows now. */
export function pushDrops(): Promise<void> {
  return serial(pushPages);
}

/** The request a dropdown started is over. Only inside the queue. */
async function ended(before: Waiting, after: PopupState): Promise<boolean> {
  // Cancelled, or another request took its place: there is nothing to report.
  if (
    after.kind === "waiting" ||
    !("tabId" in after) ||
    after.tabId !== before.tabId
  ) {
    return false;
  }
  const page = { tabId: after.tabId as number, origin: before.origin };
  if (after.kind === "filled") {
    await put(ENDED_KEY, page.tabId, null);
    await send(page, { view: await viewFor(page), filled: true });
    return true;
  }
  const asked = (await getBook()).list.find((p) => p.id === before.phoneId);
  await put<Ended>(ENDED_KEY, page.tabId, {
    kind: "ended",
    reason:
      after.kind === "denied"
        ? "denied"
        : after.kind === "timeout"
          ? "noanswer"
          : "error",
    phoneId: before.phoneId,
    phoneName: asked ? displayName(asked) : before.phoneName,
    message: after.kind === "error" ? after.message : "",
    want: before.want === "code" ? "code" : "login",
    origin: page.origin,
    expires: Date.now() + ENDED_LIFETIME_MS,
  });
  return true;
}

/** The stored popup state changed, from `before` to `after`. */
export function dropStateChanged(
  before: PopupState | undefined,
  after: PopupState | undefined,
): Promise<void> {
  return serial(async () => {
    const next: PopupState = after ?? { kind: "idle" };
    let over = false;
    if (
      before?.kind === "waiting" &&
      before.box === true &&
      !(next.kind === "waiting" && next.q === before.q)
    ) {
      over = await ended(before, next);
    }
    if (next.kind === "filled") {
      // Filled some other way: an earlier "No answer" says nothing any more.
      await put(ENDED_KEY, next.tabId, null);
    }
    await pushPages();
    // It ended on the page, so the popup is not to show it again later. Only
    // while it is still this result.
    if (over && JSON.stringify(await getState()) === JSON.stringify(next)) {
      await setState({ kind: "idle" });
    }
  });
}

export function dropTabClosed(tabId: number): Promise<void> {
  return serial(async () => {
    await put(PAGES_KEY, tabId, null);
    await put(ENDED_KEY, tabId, null);
  });
}

/** One message of a content script; the tab and origin are the browser's. */
export async function handleDrop(
  message: DropMessage,
  from: Page,
): Promise<DropReply | DropPassword> {
  const view = await viewFor(from);
  if (!view) {
    return { view: null };
  }
  const { tabId, origin } = from;
  // Before anything starts, so that what happens meanwhile reaches the page.
  await setPage(tabId, origin);
  let filled = false;
  switch (message.type) {
    case "drop:box":
      break;
    case "drop:open":
      // Only a login box: a new-password one must not get the old password.
      filled =
        (message.box === "login" || message.box === "login-or-code") &&
        (await fillHeldPassword(tabId, origin));
      break;
    case "drop:fill": {
      if (view.busy || view.state.kind === "waiting") {
        break;
      }
      await setEnded(from, null);
      const error = await startFill(message.want, {
        tabId,
        origin,
        phoneId: message.phoneId,
      });
      if (error) {
        await setEnded(from, {
          reason: "error",
          phoneId: message.phoneId,
          phoneName:
            view.phones.find((p) => p.id === message.phoneId)?.name ?? "",
          message: error,
          want: message.want,
        });
      }
      break;
    }
    case "drop:cancel":
      if (startedBy(await getState(), from)) {
        await cancel();
      }
      break;
    case "drop:dismiss":
      await setEnded(from, null);
      break;
    case "drop:generate":
      return { password: generatePassword(await loadOptions()) };
    case "drop:use": {
      const result = await usePassword(message.password, { tabId, origin });
      filled = result.filled;
      if (result.filled) {
        await setEnded(from, null);
      } else if (result.error) {
        await setEnded(from, {
          reason: "error",
          phoneId: "",
          phoneName: "",
          message: result.error,
        });
      }
      break;
    }
    case "drop:hide":
      await addHidden(new URL(origin).host);
      await setEnded(from, null);
      await setPage(tabId, null);
      return { view: null };
  }
  const next = await viewFor(from);
  return filled ? { view: next, filled } : { view: next };
}
