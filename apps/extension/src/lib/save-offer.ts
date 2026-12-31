// The offer to save a login, per tab: what the card on a page shows, and what
// happens to the typed login behind it. Everything is in session storage, and a
// password only in the pending logins.

import { cancel, sendingSave, setSaveHook, startSave } from "./controller.ts";
import { forgetFilled, wasFilled } from "./filled-logins.ts";
import {
  addPending,
  getPending,
  listPending,
  type PendingLogin,
  removePending,
  removeTyped,
  setPendingExpiry,
  setPendingUsername,
  sweepPending,
} from "./pending.ts";
import type {
  CardReply,
  CardState,
  CardUpdate,
  CardView,
  PageMessage,
} from "./save-messages.ts";
import { addNever, neverList, offerOn } from "./save-settings.ts";
import { displayName, getBook, getPairing, getState } from "./state.ts";

/** How long a typed login is kept after it is submitted, or after "No answer". */
export const TYPED_LIFETIME_MS = 120_000;
/** A saved card closes itself after 3 seconds; this is for one a new page still has to draw. */
const SAVED_LIFETIME_MS = 10_000;
export const SWEEP_ALARM = "save-expiry";

const OFFERS_KEY = "saveOffers";
const USERNAMES_KEY = "saveUsernames";
const MAX_PASSWORD_LENGTH = 1024;
const MAX_USERNAME_LENGTH = 256;

interface Offer {
  id: string;
  tabId: number;
  /** The pending login: a typed one, or a generated one from the list. */
  itemId: string;
  origin: string;
  username: string;
  generated: boolean;
  shown: boolean;
  status: CardState;
  /** The phone chosen on the card, then the one asked; absent = the current one. */
  phoneId?: string;
  phoneName: string;
  deadline: number;
  expires: number;
}

type Offers = Record<string, Offer>;
/** The username of a two-page login, between its pages, for its site only. */
type Usernames = Record<
  string,
  { username: string; origin: string; expires: number }
>;

let chain: Promise<unknown> = Promise.resolve();
function serial<T>(fn: () => Promise<T>): Promise<T> {
  const run = chain.then(fn);
  chain = run.catch(() => {});
  return run;
}

async function read<T extends Record<string, { expires: number }>>(
  key: string,
): Promise<T> {
  const stored = await chrome.storage.session.get(key);
  const all = (stored[key] ?? {}) as T;
  const now = Date.now();
  return Object.fromEntries(
    Object.entries(all).filter(([, value]) => value.expires > now),
  ) as T;
}

async function write(key: string, value: object): Promise<void> {
  if (Object.keys(value).length === 0) {
    await chrome.storage.session.remove(key);
  } else {
    await chrome.storage.session.set({ [key]: value });
  }
}

const readOffers = () => read<Offers>(OFFERS_KEY);
const readUsernames = () => read<Usernames>(USERNAMES_KEY);

/** The item whose request is waiting, which is never dropped. */
async function waitingItem(): Promise<string | undefined> {
  const state = await getState();
  return state.kind === "waiting" ? state.itemId : undefined;
}

async function scheduleSweep(): Promise<void> {
  const times = [
    ...Object.values(await readOffers()).map((o) => o.expires),
    ...Object.values(await readUsernames()).map((u) => u.expires),
  ];
  const typed = await sweepPending();
  if (typed !== null) {
    times.push(typed);
  }
  try {
    if (times.length) {
      await chrome.alarms.create(SWEEP_ALARM, { when: Math.min(...times) });
    } else {
      await chrome.alarms.clear(SWEEP_ALARM);
    }
  } catch {
    // alarms are best effort; expiry is also checked on every read
  }
}

/** The card has a Save or Try again. */
function offersSave({ status }: Offer): boolean {
  return status === "offer" || status === "noanswer";
}

/** A choice of a phone that is no longer paired is forgotten. */
async function dropGoneChoices(): Promise<Offers> {
  const offers = await readOffers();
  const { list } = await getBook();
  const gone = Object.values(offers).filter(
    (o) => offersSave(o) && o.phoneId && !list.some((p) => p.id === o.phoneId),
  );
  if (gone.length) {
    for (const offer of gone) {
      delete offer.phoneId;
    }
    await write(OFFERS_KEY, offers);
  }
  return offers;
}

async function view(offer: Offer | undefined): Promise<CardView | null> {
  if (!offer || !(await offerOn())) {
    return null;
  }
  const book = await getBook();
  if (offer.status === "offer" && !book.current) {
    return null;
  }
  const current = await getState();
  // The page learns of the phones only where there is a choice to make.
  const choice = book.list.length > 1 && offersSave(offer);
  const chosen = book.list.find((p) => p.id === offer.phoneId) ?? book.current;
  return {
    id: offer.id,
    state: offer.status,
    host: new URL(offer.origin).host,
    username: offer.username,
    generated: offer.generated,
    phoneName: offer.phoneName,
    phones: choice
      ? book.list.map((p) => ({ id: p.id, name: displayName(p) }))
      : [],
    phoneId: (choice && chosen?.id) || "",
    deadline: offer.deadline,
    expires: offer.expires,
    shown: offer.shown,
    busy:
      current.kind === "pairing" ||
      (current.kind === "waiting" && current.itemId !== offer.itemId),
  };
}

async function cardOf(tabId: number): Promise<CardView | null> {
  return view((await readOffers())[tabId]);
}

/**
 * Posts at once and is never waited for: a busy tab, or one showing an alert(),
 * answers late or never, and would hold up the queue and every other tab.
 */
async function send(tabId: number, card: CardView | null): Promise<void> {
  const update: CardUpdate = { type: "card:update", card };
  try {
    await chrome.tabs.sendMessage(tabId, update, { frameId: 0 });
  } catch {
    // the tab has no content script right now; it asks when its page loads
  }
}

/** Tells every page with a card what it shows now. */
export async function pushCards(): Promise<void> {
  for (const offer of Object.values(await serial(dropGoneChoices))) {
    void send(offer.tabId, await view(offer));
  }
}

/** Drops a tab's offer and username, and its typed login unless a request waits for it. */
async function forget(tabId: number): Promise<void> {
  const offers = await readOffers();
  delete offers[tabId];
  await write(OFFERS_KEY, offers);
  const usernames = await readUsernames();
  delete usernames[tabId];
  await write(USERNAMES_KEY, usernames);
  await removeTyped(tabId, await waitingItem());
}

async function submit(
  tabId: number,
  origin: string,
  typed: string,
  password: string,
): Promise<CardView | null> {
  const expires = Date.now() + TYPED_LIFETIME_MS;
  let username = typed.trim().slice(0, MAX_USERNAME_LENGTH);
  const host = new URL(origin).host;
  const quietSite = async () =>
    !(await getBook()).current || (await neverList()).includes(host);

  const usernames = await readUsernames();
  // Another site: the kept one is not for it, and does not wait for a way back.
  if (usernames[tabId] && usernames[tabId].origin !== origin) {
    delete usernames[tabId];
    await write(USERNAMES_KEY, usernames);
  }
  if (!password) {
    if (username && !(await quietSite())) {
      usernames[tabId] = { username, origin, expires };
      await write(USERNAMES_KEY, usernames);
    }
    return cardOf(tabId);
  }
  username ||= usernames[tabId]?.username ?? "";

  const pending = await listPending();
  const generated = pending.find(
    (p) =>
      p.source === "generated" &&
      p.tabId === tabId &&
      p.origin === origin &&
      p.password === password,
  );
  if (generated && username) {
    await setPendingUsername(generated.id, username);
  }
  username ||= generated?.username ?? "";

  const offers = await readOffers();
  const earlier = offers[tabId];
  if (earlier) {
    const item = pending.find((p) => p.id === earlier.itemId);
    // The same login again (Enter and submit are both seen): one card.
    if (
      (earlier.status === "offer" || earlier.status === "waiting") &&
      earlier.origin === origin &&
      earlier.username === username &&
      item?.password === password
    ) {
      if (earlier.status === "offer") {
        offers[tabId] = { ...earlier, expires };
        await write(OFFERS_KEY, offers);
        await setPendingExpiry(earlier.itemId, expires);
      }
      return view(offers[tabId]);
    }
    delete offers[tabId];
    await write(OFFERS_KEY, offers);
  }
  await removeTyped(tabId, await waitingItem());

  if (
    /[\r\n]/.test(password) ||
    password.length > MAX_PASSWORD_LENGTH ||
    (await quietSite()) ||
    (await wasFilled(tabId, origin, password))
  ) {
    return null;
  }

  const item: Pick<PendingLogin, "id"> =
    generated ??
    (await addPending({
      tabId,
      origin,
      username,
      password,
      source: "typed",
      expires,
    }));
  offers[tabId] = {
    id: crypto.randomUUID(),
    tabId,
    itemId: item.id,
    origin,
    username,
    generated: generated !== undefined,
    shown: false,
    status: "offer",
    phoneName: "",
    deadline: 0,
    expires,
  };
  await write(OFFERS_KEY, offers);
  return view(offers[tabId]);
}

/** A second Save click while the first is still being sent does nothing. */
let starting = false;

async function save(tabId: number, id: string): Promise<void> {
  if (starting) {
    return;
  }
  starting = true;
  try {
    // Queued, so a phone chosen just before is in it.
    const offer = await serial(async () => (await readOffers())[tabId]);
    if (
      offer?.id !== id ||
      !offersSave(offer) ||
      (await getState()).kind === "waiting"
    ) {
      return;
    }
    if (!(await getPending(offer.itemId))) {
      // Discarded or saved meanwhile.
      await serial(() => forget(tabId));
      return;
    }
    if (offer.phoneId && !(await getPairing(offer.phoneId))) {
      // Unpaired since the card showed it: no other phone is asked unseen.
      await serial(dropGoneChoices);
      return;
    }
    await startSave(offer.itemId, offer.phoneId);
  } finally {
    starting = false;
  }
}

/** Cancels a save still being sent, when a card it belongs to goes away. */
async function cancelSending(goes: (offer: Offer) => boolean): Promise<void> {
  const itemId = sendingSave();
  if (itemId === undefined) {
    return;
  }
  const offers = Object.values(await readOffers());
  if (
    offers.some((o) => o.itemId === itemId && goes(o)) &&
    sendingSave() === itemId
  ) {
    await cancel();
  }
}

/** One message of a content script; the tab and origin are the browser's. */
export async function handlePage(
  message: PageMessage,
  from: { tabId: number; origin: string },
): Promise<CardReply> {
  const { tabId, origin } = from;
  // With the switch off, a page still open with the script gets nothing.
  if (!(await offerOn())) {
    return { card: null };
  }
  if (message.type === "card:save") {
    await save(tabId, message.id);
    // After any end of the save still being written.
    return { card: await serial(() => cardOf(tabId)) };
  }
  if (message.type === "card:cancel") {
    const offer = (await readOffers())[tabId];
    if (offer?.id === message.id && (await waitingItem()) === offer.itemId) {
      await cancel();
    }
    return { card: await cardOf(tabId) };
  }
  if (message.type === "card:close") {
    // Outside the queue: cancel() reports back through it.
    await cancelSending((o) => o.tabId === tabId && o.id === message.id);
  }
  return serial(async () => {
    switch (message.type) {
      case "card:submit": {
        const card = await submit(
          tabId,
          origin,
          message.username,
          message.password,
        );
        await scheduleSweep();
        return { card };
      }
      case "card:ready":
        return { card: await cardOf(tabId) };
      case "card:show": {
        const offers = await readOffers();
        const offer = offers[tabId];
        if (offer && !offer.shown) {
          offers[tabId] = { ...offer, shown: true };
          await write(OFFERS_KEY, offers);
        }
        return { card: await view(offers[tabId]) };
      }
      case "card:phone": {
        const offers = await readOffers();
        const offer = offers[tabId];
        if (
          offer?.id === message.id &&
          offersSave(offer) &&
          (await getPairing(message.phoneId))
        ) {
          offers[tabId] = { ...offer, phoneId: message.phoneId };
          await write(OFFERS_KEY, offers);
        }
        return { card: await view(offers[tabId]) };
      }
      default: {
        const offer = (await readOffers())[tabId];
        if (offer?.id !== message.id || offer.status === "waiting") {
          return { card: await view(offer) };
        }
        if (message.type === "card:never") {
          if (offer.generated) {
            return { card: await view(offer) };
          }
          await addNever(new URL(offer.origin).host);
        }
        await forget(tabId);
        await scheduleSweep();
        return { card: null };
      }
    }
  });
}

/** A save request began or ended, from the card or from the popup. */
setSaveHook((event) =>
  serial(async () => {
    const offers = await readOffers();
    const mine = Object.values(offers).filter((o) => o.itemId === event.itemId);
    const now = Date.now();
    if (event.kind === "started") {
      // Not dropped while it waits; this end is a safety net only.
      const expires = event.deadline + TYPED_LIFETIME_MS;
      await setPendingExpiry(event.itemId, expires);
      for (const offer of mine) {
        offers[offer.tabId] = {
          ...offer,
          status: "waiting",
          phoneId: event.phoneId,
          phoneName: event.phoneName,
          deadline: event.deadline,
          expires,
        };
      }
    } else {
      const item = await getPending(event.itemId);
      if (event.outcome === "noanswer") {
        await setPendingExpiry(event.itemId, now + TYPED_LIFETIME_MS);
      } else if (item?.source === "typed") {
        await removePending(event.itemId);
      }
      for (const offer of mine) {
        if (event.outcome === "cancelled") {
          delete offers[offer.tabId];
        } else {
          offers[offer.tabId] = {
            ...offer,
            status: event.outcome,
            expires:
              now +
              (event.outcome === "saved"
                ? SAVED_LIFETIME_MS
                : TYPED_LIFETIME_MS),
          };
        }
      }
    }
    await write(OFFERS_KEY, offers);
    await scheduleSweep();
    for (const offer of mine) {
      void send(offer.tabId, await view(offers[offer.tabId]));
    }
  }),
);

export async function offerTabClosed(tabId: number): Promise<void> {
  await cancelSending((o) => o.tabId === tabId);
  return serial(async () => {
    await forget(tabId);
    await forgetFilled(tabId);
    await scheduleSweep();
  });
}

/** The switch went off: nothing typed stays, and open cards go away. */
export async function dropOffers(): Promise<void> {
  await cancelSending(() => true);
  return serial(async () => {
    const offers = await readOffers();
    await write(OFFERS_KEY, {});
    await write(USERNAMES_KEY, {});
    await removeTyped(null, await waitingItem());
    await scheduleSweep();
    for (const offer of Object.values(offers)) {
      void send(offer.tabId, null);
    }
  });
}

/** Removes what has expired, also what expired while the service worker slept. */
export function sweepOffers(): Promise<void> {
  return serial(async () => {
    await write(OFFERS_KEY, await readOffers());
    await write(USERNAMES_KEY, await readUsernames());
    await scheduleSweep();
  });
}
