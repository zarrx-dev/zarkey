// The relay does not reply: the real relay.ts, with a fetch that stays open.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { REQUEST_LIFETIME_MS } from "./config.ts";
import {
  cancel,
  startFill,
  startSave,
  tabClosed,
  unpair,
} from "./controller.ts";
import { addPending, listPending } from "./pending.ts";
import {
  dropOffers,
  handlePage,
  offerTabClosed,
  TYPED_LIFETIME_MS,
} from "./save-offer.ts";
import { addPairing, getState } from "./state.ts";
import { fakeAlarms, makePairing, memoryArea } from "./test-utils.ts";

const TAB = { tabId: 4, origin: "https://example.com" };

interface Post {
  signal: AbortSignal;
  reply(): void;
}

let posts: Post[] = [];
/** The q of each withdrawn request. */
let deletes: string[] = [];
let sockets = 0;
/** A fetch whose reply was already on its way when it was aborted. */
let ignoreAbort = false;

beforeEach(() => {
  vi.useFakeTimers();
  posts = [];
  deletes = [];
  sockets = 0;
  ignoreAbort = false;
  // The platform's own timer does not follow the fake clock.
  vi.spyOn(AbortSignal, "timeout").mockImplementation((ms) => {
    const abort = new AbortController();
    setTimeout(() => abort.abort(new Error("timeout")), ms);
    return abort.signal;
  });
  vi.stubGlobal("fetch", (_url: string, init: RequestInit) => {
    if (init.method === "DELETE") {
      deletes.push(JSON.parse(init.body as string).q);
      return Promise.resolve(new Response(null, { status: 204 }));
    }
    const signal = init.signal as AbortSignal;
    return new Promise<Response>((resolve, reject) => {
      posts.push({
        signal,
        reply: () => resolve(new Response(null, { status: 201 })),
      });
      if (!ignoreAbort) {
        signal.addEventListener("abort", () => reject(signal.reason));
      }
    });
  });
  vi.stubGlobal(
    "WebSocket",
    class {
      constructor() {
        sockets += 1;
      }
      addEventListener(): void {}
      close(): void {}
    },
  );
  vi.stubGlobal("chrome", {
    runtime: { id: "ext", getPlatformInfo: async () => ({}) },
    storage: { session: memoryArea(), local: memoryArea() },
    alarms: fakeAlarms(),
    permissions: { contains: async () => true },
    tabs: {
      query: async () => [{ id: 9, url: "https://elsewhere.test/" }],
      sendMessage: async () => {},
    },
  });
});

afterEach(async () => {
  await cancel();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const posted = (count = 1) =>
  vi.waitFor(() => expect(posts).toHaveLength(count));

const ready = async () => (await handlePage({ type: "card:ready" }, TAB)).card;

/** A typed login with its card on show. */
async function offered() {
  const pairing = makePairing("Pixel");
  await addPairing(pairing);
  await handlePage(
    { type: "card:submit", username: "alex", password: "typed pw" },
    TAB,
  );
  const card = (await handlePage({ type: "card:show" }, TAB)).card;
  return { pairing, id: card?.id ?? "" };
}

const press = (type: "card:save" | "card:cancel" | "card:close", id: string) =>
  handlePage({ type, id }, TAB);

/** Save pressed, the request still on its way. */
async function sending() {
  const made = await offered();
  const saved = press("card:save", made.id);
  await posted();
  return { ...made, saved };
}

/** Everything the card held is gone, and the request is withdrawn. */
async function expectCancelled() {
  expect(posts[0].signal.aborted).toBe(true);
  expect(await getState()).toEqual({ kind: "idle" });
  expect(await ready()).toBeNull();
  expect(await listPending()).toEqual([]);
  expect(deletes.length).toBeGreaterThan(0);
  expect(sockets).toBe(0);
}

describe("saving while the relay does not reply", () => {
  it("shows the wait at once", async () => {
    await sending();
    expect(await ready()).toMatchObject({
      state: "waiting",
      phoneName: "Pixel",
    });
    expect(await getState()).toMatchObject({ kind: "waiting", want: "save" });
  });

  it("is cancelled at once", async () => {
    const { id, saved } = await sending();
    expect((await press("card:cancel", id)).card).toBeNull();
    expect((await saved).card).toBeNull();
    await expectCancelled();
  });

  it("is cancelled by Close", async () => {
    const { id, saved } = await sending();
    expect((await press("card:close", id)).card).toBeNull();
    await saved;
    await expectCancelled();
  });

  it("is cancelled when its tab closes", async () => {
    const { saved } = await sending();
    await offerTabClosed(TAB.tabId);
    await saved;
    await expectCancelled();
  });

  it("is cancelled when the switch goes off", async () => {
    const { saved } = await sending();
    await dropOffers();
    await saved;
    await expectCancelled();
  });

  it("is cancelled by unpairing", async () => {
    const { pairing, saved } = await sending();
    await unpair(pairing.id);
    await saved;
    await expectCancelled();
  });

  it("goes on when another tab closes", async () => {
    await sending();
    await offerTabClosed(5);
    await tabClosed(5);
    expect(posts[0].signal.aborted).toBe(false);
    expect(await getState()).toMatchObject({ kind: "waiting" });
  });

  it("gives no answer after 10 s, and Try again works", async () => {
    const { id, saved } = await sending();
    await vi.advanceTimersByTimeAsync(9_000);
    expect(await ready()).toMatchObject({ state: "waiting" });
    await vi.advanceTimersByTimeAsync(1_000);
    await saved;
    const card = await ready();
    expect(card).toMatchObject({ state: "noanswer" });
    expect((card?.expires ?? 0) - Date.now()).toBeGreaterThan(
      TYPED_LIFETIME_MS - 1_000,
    );
    expect(await getState()).toMatchObject({
      kind: "error",
      message: "Could not reach the relay.",
    });
    expect(await listPending()).toHaveLength(1);
    expect(deletes).toHaveLength(1);

    const again = press("card:save", id);
    await posted(2);
    posts[1].reply();
    expect((await again).card).toMatchObject({ state: "waiting" });
    expect(sockets).toBe(1);
  });

  it("restarts the 60 s once the relay has the request", async () => {
    const { saved } = await sending();
    await vi.advanceTimersByTimeAsync(8_000);
    posts[0].reply();
    const { card } = await saved;
    const left = (card?.deadline ?? 0) - Date.now();
    expect(left).toBeGreaterThan(REQUEST_LIFETIME_MS - 1_000);
    const state = await getState();
    expect(state).toMatchObject({ deadline: card?.deadline });
    expect(sockets).toBe(1);
  });

  it("is withdrawn again, and stays gone, on a success after Cancel", async () => {
    ignoreAbort = true;
    const { id, saved } = await sending();
    await press("card:cancel", id);
    expect(await getState()).toEqual({ kind: "idle" });
    expect(deletes).toHaveLength(1);
    posts[0].reply();
    await saved;
    expect(deletes).toHaveLength(2);
    expect(deletes[1]).toBe(deletes[0]);
    await expectCancelled();
  });

  it("sends one request for two clicks on Save", async () => {
    const { id } = await offered();
    const first = press("card:save", id);
    const second = press("card:save", id);
    await posted();
    await vi.advanceTimersByTimeAsync(100);
    expect(posts).toHaveLength(1);
    posts[0].reply();
    await Promise.all([first, second]);
  });

  it("sends one request for two saves at once from the popup", async () => {
    await addPairing(makePairing("Pixel"));
    const item = await addPending({
      tabId: 4,
      origin: TAB.origin,
      username: "alex",
      password: "generated pw",
      source: "generated",
    });
    const both = Promise.all([startSave(item.id), startSave(item.id)]);
    await posted();
    await vi.advanceTimersByTimeAsync(100);
    expect(posts).toHaveLength(1);
    // A save with no card does not end with a tab.
    await offerTabClosed(4);
    expect(posts[0].signal.aborted).toBe(false);
    await cancel();
    await both;
    expect(await getState()).toEqual({ kind: "idle" });
    expect(await listPending()).toHaveLength(1);
  });
});

describe("filling while the relay does not reply", () => {
  async function filling() {
    await addPairing(makePairing("Pixel"));
    const filled = startFill();
    await posted();
    return filled;
  }

  it.each([
    ["Cancel", () => cancel()],
    ["a closed tab", () => tabClosed(9)],
  ])("is stopped by %s", async (_name, stopIt) => {
    const filled = filling();
    await posted();
    await stopIt();
    await filled;
    expect(posts[0].signal.aborted).toBe(true);
    expect(await getState()).toEqual({ kind: "idle" });
    expect(deletes.length).toBeGreaterThan(0);
    expect(sockets).toBe(0);
  });

  it("gives up after 10 s", async () => {
    const filled = filling();
    await posted();
    await vi.advanceTimersByTimeAsync(10_000);
    await filled;
    expect(await getState()).toEqual({
      kind: "error",
      message: "Could not reach the relay.",
      tabId: 9,
    });
  });
});
