import { phoneOpenRequest, sealAnswer } from "@zarkey/protocol";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  fakeAlarms,
  fakeScripting,
  makePairing,
  memoryArea,
} from "./test-utils.ts";

const posts: { q: string; env: never }[] = [];
const registered: { id: string; matches?: string[] }[] = [];
const updates: { tabId: number; card: unknown }[] = [];
let access = true;
let onMessage: (message: { type: string; env?: unknown }) => void = () => {};
/** What the next POST waits for before the relay replies. */
let relayReply: Promise<void> | undefined;

vi.mock("./relay.ts", () => ({
  RelayHttpError: class extends Error {},
  postJson: async (_base: string, _path: string, body: unknown) => {
    posts.push(body as (typeof posts)[number]);
    const reply = relayReply;
    relayReply = undefined;
    await reply;
  },
  deleteJson: async () => {},
  openWait: (_base: string, _path: string, handler: typeof onMessage) => {
    onMessage = handler;
    return { close() {} };
  },
}));

import {
  cancel,
  discard,
  startFill,
  startPairing,
  startSave,
  unpair,
  view,
} from "./controller.ts";
import { rememberFilled } from "./filled-logins.ts";
import { addPending, listPending } from "./pending.ts";
import { syncRegistration } from "./registration.ts";
import { parsePageMessage } from "./save-messages.ts";
import {
  dropOffers,
  handlePage,
  offerTabClosed,
  pushCards,
  SWEEP_ALARM,
  sweepOffers,
  TYPED_LIFETIME_MS,
} from "./save-offer.ts";
import { addNever, neverList, setOfferChosen } from "./save-settings.ts";
import { isFromOwnPage, pageSender } from "./sender.ts";
import { addPairing, getState } from "./state.ts";

const ORIGIN = "https://example.com";
const TAB = { tabId: 4, origin: ORIGIN };
const PASSWORD = "typed s3cret";

let session = memoryArea();
let local = memoryArea();
let alarms = fakeAlarms();

beforeEach(async () => {
  session = memoryArea();
  local = memoryArea();
  alarms = fakeAlarms();
  access = true;
  relayReply = undefined;
  posts.length = 0;
  registered.length = 0;
  updates.length = 0;
  vi.stubGlobal("chrome", {
    runtime: { id: "ext", getURL: () => "chrome-extension://ext/" },
    storage: { session, local },
    alarms,
    permissions: { contains: async () => access },
    tabs: {
      query: async () => [],
      sendMessage: async (tabId: number, update: { card: unknown }) => {
        updates.push({ tabId, card: update.card });
      },
    },
    scripting: {
      getRegisteredContentScripts: async ({ ids }: { ids: string[] }) =>
        registered.filter((s) => ids.includes(s.id)),
      registerContentScripts: async (scripts: typeof registered) => {
        registered.push(...scripts);
      },
      updateContentScripts: async () => {},
      unregisterContentScripts: async ({ ids }: { ids: string[] }) => {
        const kept = registered.filter((s) => !ids.includes(s.id));
        registered.length = 0;
        registered.push(...kept);
      },
    },
  });
});

afterEach(async () => {
  await cancel();
  vi.useRealTimers();
});

async function paired() {
  const pairing = makePairing("Pixel");
  await addPairing(pairing);
  return pairing;
}

async function submit(
  password = PASSWORD,
  username = "zk-test-alpha",
  from = TAB,
) {
  return (await handlePage({ type: "card:submit", username, password }, from))
    .card;
}

const show = async (from = TAB) =>
  (await handlePage({ type: "card:show" }, from)).card;
const ready = async () => (await handlePage({ type: "card:ready" }, TAB)).card;

/** Presses Save on the card and returns the way to answer as the phone. */
async function pressSave(pairing: Awaited<ReturnType<typeof paired>>) {
  const card = await show();
  await handlePage({ type: "card:save", id: card?.id ?? "" }, TAB);
  const { q, env } = posts.at(-1) as (typeof posts)[number];
  return {
    request: phoneOpenRequest(pairing.record, q, env),
    answer: async (status: "saved" | "denied") => {
      onMessage({
        type: "answer",
        env: sealAnswer(pairing.record, q, { status }).env,
      });
      await vi.waitFor(async () => {
        expect((await getState()).kind).not.toBe("waiting");
      });
    },
  };
}

describe("messages from a web page", () => {
  const web = {
    id: "ext",
    tab: { id: 4 },
    frameId: 0,
    url: `${ORIGIN}/login`,
  } as chrome.runtime.MessageSender;

  it("takes the tab and origin from the browser", () => {
    expect(pageSender(web)).toEqual(TAB);
    expect(
      parsePageMessage({
        type: "card:submit",
        username: "a",
        password: "b",
        origin: "https://evil.example",
        tabId: 1,
      }),
    ).toEqual({ type: "card:submit", username: "a", password: "b" });
  });

  it.each([
    { frameId: 2 },
    { id: "someone-else" },
    { tab: undefined },
    { url: "chrome-extension://ext/popup.html" },
    { url: "file:///tmp/a.html" },
    { origin: "null" },
  ])("refuses %o", (change) => {
    expect(
      pageSender({ ...web, ...change } as chrome.runtime.MessageSender),
    ).toBeNull();
  });

  it("refuses wrong fields and the popup's messages", () => {
    expect(
      parsePageMessage({ type: "card:submit", username: 1, password: "b" }),
    ).toBeNull();
    expect(parsePageMessage({ type: "card:save" })).toBeNull();
    expect(parsePageMessage({ type: "save", id: "a" })).toBeNull();
    // A content script is not one of our pages, so "view" and "save" are refused.
    expect(isFromOwnPage(web)).toBe(false);
  });
});

describe("offering to save", () => {
  it("holds a typed login in session storage, out of the popup's list", async () => {
    await paired();
    const card = await submit();
    expect(card).toMatchObject({
      state: "offer",
      host: "example.com",
      username: "zk-test-alpha",
      generated: false,
      shown: false,
    });
    expect(JSON.stringify(card)).not.toContain(PASSWORD);
    expect(await listPending()).toMatchObject([{ source: "typed" }]);
    expect(JSON.stringify(local.data)).not.toContain(PASSWORD);
    expect((await view()).pending).toEqual([]);
    expect(alarms.alarms.has(SWEEP_ALARM)).toBe(true);
  });

  it.each<[string, () => Promise<unknown>, string?]>([
    ["the switch is off", () => setOfferChosen(false)],
    [
      "site access is missing",
      async () => {
        access = false;
      },
    ],
    ["the site is on the never list", () => addNever("example.com")],
    ["the password has a line break", async () => {}, "a\nb"],
    ["the password is too long", async () => {}, "x".repeat(1025)],
    [
      "the phone filled it in this tab",
      () => rememberFilled(4, ORIGIN, PASSWORD),
    ],
  ])("is quiet when %s", async (_name, arrange, password) => {
    await paired();
    await arrange();
    expect(await submit(password)).toBeNull();
    expect(await listPending()).toEqual([]);
  });

  it("is quiet with no phone paired", async () => {
    expect(await submit()).toBeNull();
    expect(await listPending()).toEqual([]);
  });

  // A box for a password or a code is read as a password when the form is sent.
  it("is quiet about a code the phone filled, even sent at once", async () => {
    const pairing = await paired();
    const tab = async () => ({ id: TAB.tabId, url: ORIGIN });
    const cards: unknown[] = [];
    Object.assign(chrome.tabs, { get: tab, query: async () => [await tab()] });
    Object.assign(chrome.scripting, {
      executeScript: fakeScripting(async () => {
        // The page sends its form while the code is being written.
        cards.push(await submit("482913"));
        return { isCodePage: true, filled: true };
      }),
    });
    await startFill("code");
    const { q } = posts.at(-1) as (typeof posts)[number];
    onMessage({
      type: "answer",
      env: sealAnswer(pairing.record, q, { status: "code", code: "482913" })
        .env,
    });
    await vi.waitFor(async () =>
      expect((await getState()).kind).toBe("filled"),
    );
    expect(cards).toEqual([null]);
    expect(await listPending()).toEqual([]);
    expect(JSON.stringify(session.data)).not.toContain("482913");
  });

  it("offers a filled password once it was changed, or on another site", async () => {
    await paired();
    await rememberFilled(4, ORIGIN, PASSWORD);
    expect(JSON.stringify(session.data)).not.toContain(PASSWORD);
    expect(await submit(`${PASSWORD}!`)).not.toBeNull();
    expect(
      await submit(PASSWORD, "a", { tabId: 4, origin: "https://other.test" }),
    ).not.toBeNull();
  });

  it("uses the username of the first page when the second has none", async () => {
    await paired();
    expect(await submit("", "a@example.com")).toBeNull();
    expect(await submit(PASSWORD, "")).toMatchObject({
      username: "a@example.com",
    });
  });

  it("does not carry that username to another site", async () => {
    await paired();
    await submit("", "a@example.com");
    const other = { tabId: 4, origin: "https://other.test" };
    expect(await submit(PASSWORD, "", other)).toMatchObject({ username: "" });
    expect(session.data.saveUsernames).toBeUndefined();
    expect(await submit(`${PASSWORD}2`, "")).toMatchObject({ username: "" });
  });

  it("keeps each tab's username apart", async () => {
    await paired();
    const five = { tabId: 5, origin: ORIGIN };
    await submit("", "a@example.com");
    await submit("", "five@example.com", five);
    await submit(PASSWORD, "", { tabId: 4, origin: "https://other.test" });
    expect(await submit(PASSWORD, "", five)).toMatchObject({
      username: "five@example.com",
    });
  });

  it("does not use a username kept without its site", async () => {
    await paired();
    await session.set({
      saveUsernames: {
        4: { username: "old@example.com", expires: Date.now() + 60_000 },
      },
    });
    expect(await submit(PASSWORD, "")).toMatchObject({ username: "" });
  });

  it("replaces an older typed login and keeps one for the same login", async () => {
    await paired();
    const first = await submit();
    expect((await submit())?.id).toBe(first?.id);
    expect((await submit("another"))?.id).not.toBe(first?.id);
    expect(await listPending()).toMatchObject([{ password: "another" }]);
  });

  it("drops the older one when a newer submit is quiet", async () => {
    await paired();
    await submit("wrong one");
    await rememberFilled(4, ORIGIN, PASSWORD);
    expect(await submit()).toBeNull();
    expect(await ready()).toBeNull();
    expect(await listPending()).toEqual([]);
  });

  it("drops it after two minutes, also when the worker slept", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    await paired();
    await submit("", "a@example.com");
    await submit();
    vi.setSystemTime(Date.now() + TYPED_LIFETIME_MS + 1);
    expect(await ready()).toBeNull();
    expect(await listPending()).toEqual([]);
    await sweepOffers();
    expect(session.data.pendingLogins).toBeUndefined();
    expect(session.data.saveOffers).toBeUndefined();
    expect(session.data.saveUsernames).toBeUndefined();
    expect(alarms.alarms.has(SWEEP_ALARM)).toBe(false);
  });

  it("drops it on close, on a closed tab and when the switch goes off", async () => {
    await paired();
    const card = await submit();
    await handlePage({ type: "card:close", id: card?.id ?? "" }, TAB);
    expect(await listPending()).toEqual([]);

    await submit();
    await offerTabClosed(4);
    expect(await listPending()).toEqual([]);

    await submit();
    await dropOffers();
    expect(await listPending()).toEqual([]);
    expect(updates.at(-1)).toEqual({ tabId: 4, card: null });
  });

  it("remembers the host for Never for this site", async () => {
    await paired();
    const card = await submit();
    await handlePage({ type: "card:never", id: card?.id ?? "" }, TAB);
    expect(await neverList()).toEqual(["example.com"]);
    expect(await listPending()).toEqual([]);
    expect(await submit()).toBeNull();
  });
});

describe("saving from the card", () => {
  it("sends the login, follows it over pages and shows Saved", async () => {
    const pairing = await paired();
    await submit();
    const { request, answer } = await pressSave(pairing);
    expect(request).toMatchObject({
      kind: "save",
      origin: ORIGIN,
      username: "zk-test-alpha",
      password: PASSWORD,
    });
    // A new page of the tab, and the popup opened meanwhile.
    expect(await ready()).toMatchObject({
      state: "waiting",
      shown: true,
      phoneName: "Pixel",
    });
    expect((await view()).state).toMatchObject({
      kind: "waiting",
      want: "save",
    });
    await answer("saved");
    expect((await view()).state.kind).toBe("saved");
    expect(await ready()).toMatchObject({ state: "saved" });
    expect(await listPending()).toEqual([]);
  });

  it("forgets a denied login", async () => {
    const pairing = await paired();
    await submit();
    const { answer } = await pressSave(pairing);
    await answer("denied");
    expect(await ready()).toMatchObject({ state: "denied" });
    expect(await listPending()).toEqual([]);
  });

  it("keeps it through the wait and two minutes after no answer", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const pairing = await paired();
    await submit();
    vi.setSystemTime(Date.now() + TYPED_LIFETIME_MS - 1_000);
    await pressSave(pairing);
    vi.setSystemTime(Date.now() + 30_000);
    expect(await listPending()).toHaveLength(1);
    onMessage({ type: "timeout" });
    await vi.waitFor(async () => {
      expect((await ready())?.state).toBe("noanswer");
    });
    vi.setSystemTime(Date.now() + TYPED_LIFETIME_MS - 1_000);
    const card = await ready();
    await handlePage({ type: "card:save", id: card?.id ?? "" }, TAB);
    expect(posts).toHaveLength(2);
    await cancel();
    expect(await ready()).toBeNull();
    expect(await listPending()).toEqual([]);
  });

  it("cannot start while another request waits", async () => {
    const pairing = await paired();
    await submit();
    await submit(PASSWORD, "other", { tabId: 5, origin: ORIGIN });
    await pressSave(pairing);
    const other = await show({ tabId: 5, origin: ORIGIN });
    expect(other?.busy).toBe(true);
    await handlePage(
      { type: "card:save", id: other?.id ?? "" },
      { tabId: 5, origin: ORIGIN },
    );
    expect(posts).toHaveLength(1);
  });

  it("leaves an open pairing alone", async () => {
    await paired();
    await submit();
    await startPairing();
    const { qr } = await view();
    const card = await show();
    expect(card?.busy).toBe(true);
    const reply = await handlePage(
      { type: "card:save", id: card?.id ?? "" },
      TAB,
    );
    expect(reply.card).toMatchObject({ state: "offer", busy: true });
    expect((await getState()).kind).toBe("pairing");
    expect(qr).toBeTruthy();
    expect((await view()).qr).toBe(qr);
    // Only the pairing hello.
    expect(posts).toHaveLength(1);
    expect(await listPending()).toHaveLength(1);
  });

  it("leaves a pairing alone while its hello is being sent", async () => {
    await paired();
    await submit();
    let replied = () => {};
    relayReply = new Promise<void>((resolve) => {
      replied = resolve;
    });
    const pairingDone = startPairing();
    await vi.waitFor(() => {
      expect(posts).toHaveLength(1);
    });
    const card = await show();
    const reply = await handlePage(
      { type: "card:save", id: card?.id ?? "" },
      TAB,
    );
    expect(reply.card).toMatchObject({ state: "offer" });
    expect(posts).toHaveLength(1);
    replied();
    await pairingDone;
    expect((await getState()).kind).toBe("pairing");
    expect((await view()).qr).toBeTruthy();
    expect(await listPending()).toHaveLength(1);
  });

  it("can start again once the pairing is cancelled", async () => {
    const pairing = await paired();
    await submit();
    await startPairing();
    await cancel();
    expect((await show())?.busy).toBe(false);
    const { request } = await pressSave(pairing);
    expect(request).toMatchObject({ kind: "save", password: PASSWORD });
  });

  it("is for the list item when the password was generated here", async () => {
    const pairing = await paired();
    const item = await addPending({
      tabId: 4,
      origin: ORIGIN,
      username: "",
      password: PASSWORD,
      source: "generated",
    });
    const card = await submit(PASSWORD, "typed@example.com");
    expect(card).toMatchObject({ generated: true });
    expect(await listPending()).toMatchObject([
      { id: item.id, username: "typed@example.com" },
    ]);
    // Close keeps it, and so does Never.
    await handlePage({ type: "card:never", id: card?.id ?? "" }, TAB);
    expect(await neverList()).toEqual([]);
    await handlePage({ type: "card:close", id: card?.id ?? "" }, TAB);
    expect(await listPending()).toHaveLength(1);

    await submit(PASSWORD, "typed@example.com");
    const { answer } = await pressSave(pairing);
    await answer("denied");
    expect(await listPending()).toHaveLength(1);
  });

  it("drops the card of a password discarded meanwhile", async () => {
    await paired();
    const item = await addPending({
      tabId: 4,
      origin: ORIGIN,
      username: "a",
      password: PASSWORD,
      source: "generated",
    });
    const card = await submit();
    await discard(item.id);
    const reply = await handlePage(
      { type: "card:save", id: card?.id ?? "" },
      TAB,
    );
    expect(reply.card).toBeNull();
    expect(posts).toHaveLength(0);
  });

  it("follows a save started in the popup", async () => {
    await paired();
    await submit();
    const [item] = await listPending();
    await startSave(item.id);
    expect(await ready()).toMatchObject({ state: "waiting" });
  });
});

describe("a tab that never answers", () => {
  const five = { tabId: 5, origin: ORIGIN };

  /** Tab 4 is frozen, or showing an alert(): its messages never settle. */
  function freeze() {
    vi.spyOn(chrome.tabs, "sendMessage").mockImplementation(((
      tabId: number,
      update: { card: unknown },
    ) => {
      updates.push({ tabId, card: update.card });
      return tabId === TAB.tabId ? new Promise(() => {}) : Promise.resolve();
    }) as never);
  }

  it("still has its own save sent and ended", async () => {
    const pairing = await paired();
    await submit();
    freeze();
    const { request, answer } = await pressSave(pairing);
    expect(request).toMatchObject({ kind: "save", password: PASSWORD });
    await answer("saved");
    expect(await ready()).toMatchObject({ state: "saved" });
  });

  it("does not stop another tab's updates and replies", async () => {
    await paired();
    await submit();
    await submit(PASSWORD, "other", five);
    freeze();
    const [item] = await listPending();
    void startSave(item.id);
    await vi.waitFor(() => {
      expect(posts).toHaveLength(1);
    });
    expect(await show(five)).toMatchObject({ busy: true });
    updates.length = 0;
    await pushCards();
    expect(updates).toContainEqual({
      tabId: 5,
      card: expect.objectContaining({ busy: true }),
    });
  });

  it("does not keep another tab's card when the switch goes off", async () => {
    await paired();
    await submit();
    await submit(PASSWORD, "other", five);
    freeze();
    await dropOffers();
    expect(updates).toContainEqual({ tabId: 5, card: null });
  });
});

describe("choosing the phone on the card", () => {
  /** Two phones; the second one is current. */
  async function twoPhones() {
    const first = makePairing("Pixel", 1);
    const second = makePairing("iQOO", 2);
    await addPairing(first);
    await addPairing(second);
    await submit();
    const id = (await show())?.id ?? "";
    return { first, second, id };
  }

  const choose = async (id: string, phoneId: string) =>
    (await handlePage({ type: "card:phone", id, phoneId }, TAB)).card;
  const saveNow = async (id: string) =>
    (await handlePage({ type: "card:save", id }, TAB)).card;
  /** Throws unless the last request was made for this phone. */
  const sentTo = (pairing: Awaited<ReturnType<typeof paired>>) => {
    const { q, env } = posts.at(-1) as (typeof posts)[number];
    return phoneOpenRequest(pairing.record, q, env);
  };

  it("takes only its own fields", () => {
    expect(
      parsePageMessage({ type: "card:phone", id: "o", phoneId: "p", x: 1 }),
    ).toEqual({ type: "card:phone", id: "o", phoneId: "p" });
    for (const bad of [
      { id: "o" },
      { phoneId: "p" },
      { id: "o", phoneId: 2 },
      { id: "o", phoneId: "p".repeat(4097) },
    ]) {
      expect(parsePageMessage({ type: "card:phone", ...bad })).toBeNull();
    }
  });

  it("names no phones when there is only one", async () => {
    await paired();
    await submit();
    expect(await show()).toMatchObject({ phones: [], phoneId: "" });
  });

  it("lists them only where Save is offered", async () => {
    const { first, second } = await twoPhones();
    expect(await ready()).toMatchObject({
      phones: [
        { id: first.id, name: "Pixel" },
        { id: second.id, name: "iQOO" },
      ],
      phoneId: second.id,
    });
    const { answer } = await pressSave(second);
    expect(await ready()).toMatchObject({ phones: [], phoneId: "" });
    await answer("saved");
    expect(await ready()).toMatchObject({ phones: [], phoneId: "" });
  });

  it("saves with the chosen phone and keeps the current one", async () => {
    const { first, second, id } = await twoPhones();
    // Not waited for: Save right after the choice uses it.
    const chosen = choose(id, first.id);
    await saveNow(id);
    expect((await chosen)?.phoneId).toBe(first.id);
    expect(sentTo(first)).toMatchObject({ password: PASSWORD });
    expect((await view()).currentPhoneId).toBe(second.id);
    expect(await ready()).toMatchObject({ phoneName: "Pixel" });
  });

  it("asks the same phone on Try again, unless another is picked", async () => {
    const { first, second, id } = await twoPhones();
    await choose(id, first.id);
    const noAnswer = async () => {
      onMessage({ type: "timeout" });
      await vi.waitFor(async () => {
        expect((await ready())?.state).toBe("noanswer");
      });
    };
    await saveNow(id);
    await noAnswer();
    await saveNow(id);
    expect(posts).toHaveLength(2);
    sentTo(first);
    await noAnswer();
    await choose(id, second.id);
    await saveNow(id);
    expect(posts).toHaveLength(3);
    sentTo(second);
  });

  it("remembers the phone a popup save asked", async () => {
    const { second } = await twoPhones();
    const [item] = await listPending();
    await startSave(item.id);
    sentTo(second);
    onMessage({ type: "timeout" });
    await vi.waitFor(async () => {
      expect((await ready())?.phoneId).toBe(second.id);
    });
  });

  it("accepts only a paired phone, for the tab's own offer", async () => {
    const { second, first, id } = await twoPhones();
    expect((await choose(id, "nobody"))?.phoneId).toBe(second.id);
    expect((await choose("other-offer", first.id))?.phoneId).toBe(second.id);
    await handlePage(
      { type: "card:phone", id, phoneId: first.id },
      { tabId: 5, origin: ORIGIN },
    );
    expect((await ready())?.phoneId).toBe(second.id);
  });

  it("sends nothing when the chosen phone was unpaired", async () => {
    const { first, second, id } = await twoPhones();
    await addPairing(makePairing("Third", 3));
    await choose(id, first.id);
    await unpair(first.id);
    const card = await saveNow(id);
    expect(posts).toHaveLength(0);
    expect(card).toMatchObject({ state: "offer" });
    expect(card?.phones).toHaveLength(2);
    expect(card?.phoneId).not.toBe(first.id);
    // Now that the card shows another phone, Save asks it.
    await saveNow(id);
    expect(posts).toHaveLength(1);
    expect((await view()).currentPhoneId).not.toBe(second.id);
  });

  it("goes back to the current phone when the cards are refreshed", async () => {
    const { first, second, id } = await twoPhones();
    await choose(id, first.id);
    await unpair(first.id);
    await pushCards();
    expect(updates.at(-1)?.card).toMatchObject({ phones: [], phoneId: "" });
    await saveNow(id);
    expect(posts).toHaveLength(1);
    sentTo(second);
  });

  it("does not send a save meant for a phone that is gone", async () => {
    await twoPhones();
    const [item] = await listPending();
    await startSave(item.id, "gone");
    expect(posts).toHaveLength(0);
    expect((await getState()).kind).toBe("idle");
  });
});

describe("the content script's registration", () => {
  const saveScripts = () => registered.filter((s) => s.id === "save");

  it("follows the switch and site access", async () => {
    await syncRegistration();
    await syncRegistration();
    expect(saveScripts()).toHaveLength(1);
    expect(saveScripts()[0].matches).toEqual([
      "https://*/*",
      "http://localhost/*",
      "http://127.0.0.1/*",
    ]);
    await setOfferChosen(false);
    await syncRegistration();
    expect(saveScripts()).toHaveLength(0);
    expect((await view()).offerSave).toBe(false);

    await setOfferChosen(true);
    access = false;
    await syncRegistration();
    expect(registered).toHaveLength(0);
    expect((await view()).offerSave).toBe(false);
  });
});
