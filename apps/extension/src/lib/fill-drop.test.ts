// The dropdown's side of the background, run through the real service worker
// wiring: messages with their senders, storage changes and restarts.

import { phoneOpenRequest, sealAnswer, sealProgress } from "@zarkey/protocol";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DropReply, DropUpdate, DropView } from "./drop-messages.ts";
import type { View } from "./messages.ts";
import type { StoredPairing } from "./state.ts";
import { fakeAlarms, makePairing, memoryArea } from "./test-utils.ts";

const relay = vi.hoisted(() => ({
  posts: [] as { q: string; env: never }[],
  deleted: [] as unknown[],
  postError: null as Error | null,
  message: (() => {}) as (message: { type: string; env?: unknown }) => void,
}));

vi.mock("./relay.ts", () => ({
  RelayHttpError: class extends Error {},
  fetchPairingStatus: async () => {
    throw new Error("offline");
  },
  postJson: async (_base: string, path: string, body: unknown) => {
    if (relay.postError) {
      throw relay.postError;
    }
    if (path === "/v1/requests") {
      relay.posts.push(body as (typeof relay.posts)[number]);
    }
  },
  deleteJson: async (_base: string, _path: string, body: unknown) => {
    relay.deleted.push(body);
  },
  openWait: (_base: string, _path: string, handler: typeof relay.message) => {
    relay.message = handler;
    return { close() {} };
  },
}));

const ORIGIN = "https://example.com";
const PASSWORD = "correct horse battery staple";
const TAB = 4;
const OTHER_TAB = 5;

type Listener = (...args: never[]) => unknown;

function event() {
  const listeners: Listener[] = [];
  return {
    listeners,
    addListener: (listener: Listener) => {
      listeners.push(listener);
    },
    emit: (...args: unknown[]) => {
      for (const listener of listeners) {
        (listener as (...a: unknown[]) => void)(...args);
      }
    },
  };
}

/** Like the real one: keeps copies, and says what changed. */
function area(name: string, changed: ReturnType<typeof event>) {
  const memory = memoryArea();
  const { data } = memory;
  const tell = (key: string, oldValue: unknown, newValue: unknown) => {
    if (JSON.stringify(oldValue) !== JSON.stringify(newValue)) {
      queueMicrotask(() =>
        changed.emit({ [key]: { oldValue, newValue } }, name),
      );
    }
  };
  return {
    data,
    get: async (keys?: string | string[]) =>
      structuredClone(await memory.get(keys)),
    set: async (items: Record<string, unknown>) => {
      for (const [key, value] of Object.entries(structuredClone(items))) {
        const old = data[key];
        data[key] = value;
        tell(key, old, value);
      }
    },
    remove: async (keys: string | string[]) => {
      for (const key of [keys].flat()) {
        if (key in data) {
          const old = data[key];
          delete data[key];
          tell(key, old, undefined);
        }
      }
    },
  };
}

let tabs: Map<number, string>;
let activeTab: number;
let sent: { tabId: number; message: DropUpdate }[];
let scripts: { tabId: number; name: string; args: unknown[] }[];
let registered: { id: string }[];
let access: boolean;
/** "real" runs the scanners themselves on the test document. */
let page: "login" | "identifier" | "signup" | "real";
let changed: ReturnType<typeof event>;
let local: ReturnType<typeof area>;
let session: ReturnType<typeof area>;
let alarms: ReturnType<typeof fakeAlarms>;
let messages: ReturnType<typeof event>;
let removedTabs: ReturnType<typeof event>;
let permissionsRemoved: ReturnType<typeof event>;
let controller: typeof import("./controller.ts");
let state: typeof import("./state.ts");

/** What the fake page's scanners answer. */
function scan(name: string, args: unknown[]) {
  const fill = args[0] !== null;
  switch (name) {
    case "scanLoginForm":
      return {
        hasPassword: page !== "identifier",
        usernameFilled: false,
        passwordFilled: page === "login" && fill,
      };
    case "scanSignupForm":
      return {
        isSignup: page === "signup",
        username: "",
        passwordFilled: page === "signup" && fill,
        usernameFilled: false,
      };
    case "scanIdentifierForm":
      return {
        isIdentifierPage: page === "identifier",
        filled: page === "identifier" && fill,
        isEmail: true,
      };
    case "scanCodeForm":
      return { isCodePage: true, filled: fill };
    default:
      return { isBox: false, filled: false };
  }
}

function fakeChrome() {
  return {
    runtime: {
      id: "ext",
      getURL: () => "chrome-extension://ext/",
      getManifest: () => ({ version: "0" }),
      onMessage: messages,
      onConnect: event(),
      onUpdateAvailable: event(),
      onStartup: event(),
      onInstalled: event(),
      reload() {},
    },
    storage: { session, local, onChanged: changed },
    alarms: { ...alarms, onAlarm: event() },
    action: { setBadgeText: async () => {}, setBadgeBackgroundColor() {} },
    permissions: {
      contains: async () => access,
      onAdded: event(),
      onRemoved: permissionsRemoved,
    },
    tabs: {
      onRemoved: removedTabs,
      onUpdated: event(),
      query: async () => [{ id: activeTab, url: tabs.get(activeTab) }],
      get: async (id: number) => {
        const url = tabs.get(id);
        if (url === undefined) {
          throw new Error("no tab");
        }
        return { id, url };
      },
      sendMessage: async (tabId: number, message: DropUpdate) => {
        sent.push({ tabId, message });
      },
    },
    scripting: {
      getRegisteredContentScripts: async ({ ids }: { ids: string[] }) =>
        registered.filter((s) => ids.includes(s.id)),
      registerContentScripts: async (added: { id: string }[]) => {
        registered.push(...added);
      },
      updateContentScripts: async () => {},
      unregisterContentScripts: async ({ ids }: { ids: string[] }) => {
        registered = registered.filter((s) => !ids.includes(s.id));
      },
      executeScript: async (inject: {
        target: { tabId: number };
        func: { name: string };
        args: unknown[];
      }) => {
        const { name } = inject.func;
        scripts.push({ tabId: inject.target.tabId, name, args: inject.args });
        const real = inject.func as (...args: unknown[]) => unknown;
        const result =
          page === "real" ? real(...inject.args) : scan(name, inject.args);
        return [{ result }];
      },
    },
  };
}

const settle = async () => {
  for (let i = 0; i < 20; i += 1) {
    await new Promise((r) => setTimeout(r, 0));
  }
};

/** A service worker starting, on the storage it finds. */
async function startWorker() {
  vi.resetModules();
  changed.listeners.length = 0;
  messages.listeners.length = 0;
  removedTabs.listeners.length = 0;
  permissionsRemoved.listeners.length = 0;
  vi.stubGlobal("defineBackground", (main: () => void) => main);
  controller = await import("./controller.ts");
  state = await import("./state.ts");
  const background = await import("../entrypoints/background.ts");
  (background.default as unknown as () => void)();
  await settle();
}

beforeEach(async () => {
  tabs = new Map([
    [TAB, `${ORIGIN}/login`],
    [OTHER_TAB, `${ORIGIN}/other`],
  ]);
  activeTab = TAB;
  sent = [];
  scripts = [];
  registered = [];
  access = true;
  page = "login";
  relay.posts.length = 0;
  relay.deleted.length = 0;
  relay.postError = null;
  changed = event();
  messages = event();
  removedTabs = event();
  permissionsRemoved = event();
  local = area("local", changed);
  session = area("session", changed);
  alarms = fakeAlarms();
  vi.stubGlobal("chrome", fakeChrome());
  await startWorker();
});

afterEach(async () => {
  await controller.cancel();
  await settle();
  vi.useRealTimers();
});

function deliver(message: unknown, sender: unknown): Promise<unknown> {
  return new Promise((resolve) => {
    const listener = messages.listeners[0] as (
      m: unknown,
      s: unknown,
      r: (value: unknown) => void,
    ) => boolean;
    if (!listener(message, sender, resolve)) {
      resolve(undefined);
    }
  });
}

/** A message from the content script of a tab, as the browser would pass it. */
async function fromPage(
  message: unknown,
  tabId = TAB,
  url = tabs.get(tabId),
): Promise<DropReply> {
  const reply = await deliver(message, {
    id: "ext",
    tab: { id: tabId },
    frameId: 0,
    url,
  });
  await settle();
  return reply as DropReply;
}

async function popup(request: unknown): Promise<View> {
  const reply = await deliver(request, {
    id: "ext",
    url: "chrome-extension://ext/popup.html",
  });
  await settle();
  return reply as View;
}

async function paired(name = "Pixel", pairedAt = 1): Promise<StoredPairing> {
  const pairing = makePairing(name, pairedAt);
  await state.addPairing(pairing);
  await settle();
  return pairing;
}

const box = (tabId = TAB) => fromPage({ type: "drop:box" }, tabId);
const fill = (
  pairing: StoredPairing,
  want: "login" | "code" = "login",
  tabId = TAB,
) => fromPage({ type: "drop:fill", phoneId: pairing.id, want }, tabId);

const lastQ = () => (relay.posts.at(-1) as (typeof relay.posts)[number]).q;

async function answer(
  pairing: StoredPairing,
  body: Parameters<typeof sealAnswer>[2],
) {
  relay.message({
    type: "answer",
    env: sealAnswer(pairing.record, lastQ(), body).env,
  });
  await settle();
}

const approve = (pairing: StoredPairing) =>
  answer(pairing, {
    status: "approved",
    username: "alex@example.com",
    password: PASSWORD,
  });

const to = (tabId: number) =>
  sent.filter((s) => s.tabId === tabId).map((s) => s.message);
const last = (tabId = TAB) => to(tabId).at(-1);
const kind = (view: DropView | null | undefined) => view?.state.kind;
const stored = () => JSON.stringify([session.data, local.data]);

describe("what a login box is told", () => {
  it("nothing without a phone", async () => {
    expect(await box()).toEqual({ view: null });
  });

  it("the phones, the current one first, and the rows", async () => {
    const first = await paired("Pixel", 1);
    const second = await paired("iQOO", 2);
    const third = await paired("Nothing", 3);
    await popup({ type: "select-phone", id: second.id });
    expect(await box()).toEqual({
      view: {
        phones: [
          { id: second.id, name: "iQOO" },
          { id: first.id, name: "Pixel" },
          { id: third.id, name: "Nothing" },
        ],
        state: { kind: "menu" },
        busy: false,
      },
    });
  });

  it.each<[string, () => Promise<unknown>]>([
    ["the switch is off", () => local.set({ showInBoxes: false })],
    ["the site is hidden", () => local.set({ hiddenOn: ["example.com"] })],
    [
      "site access is missing",
      async () => {
        access = false;
      },
    ],
  ])("nothing when %s, whatever it asks", async (_name, arrange) => {
    const pairing = await paired();
    await arrange();
    await settle();
    for (const message of [
      { type: "drop:box" },
      { type: "drop:open", box: "login" },
      { type: "drop:fill", phoneId: pairing.id, want: "login" },
      { type: "drop:cancel" },
      { type: "drop:dismiss" },
      { type: "drop:generate" },
      { type: "drop:use", password: "p" },
      { type: "drop:hide" },
    ]) {
      expect(await fromPage(message)).toEqual({ view: null });
    }
    expect(relay.posts).toEqual([]);
    expect(scripts).toEqual([]);
  });

  it("is not for frames, other senders or wrong fields", async () => {
    await paired();
    const web = { id: "ext", tab: { id: TAB }, url: `${ORIGIN}/login` };
    expect(
      await deliver({ type: "drop:box" }, { ...web, frameId: 2 }),
    ).toBeUndefined();
    expect(
      await deliver({ type: "drop:fill" }, { ...web, frameId: 0 }),
    ).toBeUndefined();
    // A content script cannot send what the popup sends.
    expect(
      await deliver({ type: "fill" }, { ...web, frameId: 0 }),
    ).toBeUndefined();
    expect(relay.posts).toEqual([]);
  });
});

describe("a request from the dropdown", () => {
  it("asks the chosen phone for this page, and makes it current", async () => {
    const first = await paired("Pixel", 1);
    await paired("iQOO", 2);
    await box();
    // The popup looks at another tab: the sender's tab counts.
    activeTab = OTHER_TAB;
    const reply = await fromPage({
      type: "drop:fill",
      phoneId: first.id,
      want: "login",
      tabId: OTHER_TAB,
      origin: "https://evil.example",
    });
    expect(reply.view?.state).toMatchObject({
      kind: "waiting",
      phoneName: "Pixel",
      want: "login",
      matched: false,
    });
    expect(reply.view?.busy).toBe(false);
    expect(reply.view?.phones[0].id).toBe(first.id);
    const { q, env } = relay.posts[0];
    expect(phoneOpenRequest(first.record, q, env)).toMatchObject({
      origin: ORIGIN,
      kind: "login",
    });
    expect(await state.getState()).toMatchObject({ tabId: TAB, box: true });
    expect(last()?.view?.state.kind).toBe("waiting");
  });

  it("is not started while one waits, here or elsewhere", async () => {
    const pairing = await paired();
    await box();
    await box(OTHER_TAB);
    await fill(pairing);
    expect(kind((await fill(pairing)).view)).toBe("waiting");
    const other = await fill(pairing, "login", OTHER_TAB);
    expect(other.view).toMatchObject({ busy: true, state: { kind: "menu" } });
    expect(relay.posts).toHaveLength(1);
    expect(relay.deleted).toEqual([]);
  });

  it("is started once when two tabs ask at the same moment", async () => {
    const pairing = await paired();
    await Promise.all([fill(pairing), fill(pairing, "login", OTHER_TAB)]);
    expect(relay.posts).toHaveLength(1);
  });

  it("leaves an open pairing alone", async () => {
    const pairing = await paired();
    await popup({ type: "start-pairing" });
    const reply = await fill(pairing);
    expect(reply.view?.busy).toBe(true);
    expect((await state.getState()).kind).toBe("pairing");
    expect(relay.posts).toEqual([]);
  });

  it("asks nobody when the chosen phone is gone", async () => {
    await paired();
    const reply = await fromPage({
      type: "drop:fill",
      phoneId: "gone",
      want: "login",
    });
    expect(kind(reply.view)).toBe("menu");
    expect(relay.posts).toEqual([]);
  });

  it("is refused for a tab that moved to another origin", async () => {
    const pairing = await paired();
    tabs.set(TAB, "https://other.test/");
    const reply = await fromPage(
      { type: "drop:fill", phoneId: pairing.id, want: "login" },
      TAB,
      `${ORIGIN}/login`,
    );
    expect(reply.view?.state).toMatchObject({
      kind: "ended",
      reason: "error",
      message: "No page to fill.",
    });
    expect(relay.posts).toEqual([]);
  });

  it("tells the page about the tapped number, then the fill", async () => {
    const pairing = await paired();
    await box();
    await fill(pairing);
    relay.message({
      type: "progress",
      env: sealProgress(pairing.record, lastQ(), { status: "matched" }).env,
    });
    await settle();
    expect(last()?.view?.state).toMatchObject({ matched: true });

    sent = [];
    await approve(pairing);
    expect(to(TAB)[0]).toEqual({
      type: "drop:update",
      view: {
        phones: [{ id: pairing.id, name: "Pixel" }],
        state: { kind: "menu" },
        busy: false,
      },
      filled: true,
    });
    expect(
      to(TAB)
        .slice(1)
        .some((m) => m.filled),
    ).toBe(false);
    expect(await state.getState()).toEqual({ kind: "idle" });
    expect((await popup({ type: "view" })).state).toEqual({ kind: "idle" });
    expect(JSON.stringify(sent)).not.toContain(PASSWORD);
    expect(stored()).not.toContain(PASSWORD);
  });

  it("ends as filled beside a masked box that is not a password", async () => {
    const pairing = await paired();
    page = "real";
    document.body.innerHTML = `<input name="username" id="u">
      <input type="password" id="pin" maxlength="1">`;
    await box();
    await fill(pairing);
    await approve(pairing);
    const value = (id: string) =>
      (document.getElementById(id) as HTMLInputElement).value;
    expect(value("u")).toBe("alex@example.com");
    expect(value("pin")).toBe("");
    expect(to(TAB).some((m) => m.filled)).toBe(true);
    expect(await state.getState()).toEqual({ kind: "idle" });
    // The password is held for the next page and never goes into this one.
    expect((await fromPage({ type: "drop:open", box: "login" })).filled).toBe(
      undefined,
    );
    expect(value("pin")).toBe("");
    document.body.innerHTML = "";
  });

  it("asks for a code on a code box", async () => {
    const pairing = await paired();
    await box();
    const reply = await fill(pairing, "code");
    expect(reply.view?.state).toMatchObject({ want: "code" });
    await answer(pairing, { status: "code", code: "123456" });
    expect(to(TAB).some((m) => m.filled)).toBe(true);
    expect(await state.getState()).toEqual({ kind: "idle" });
  });

  it.each<[string, (p: StoredPairing) => Promise<void>, object]>([
    [
      "denied",
      (p) => answer(p, { status: "denied" }),
      { reason: "denied", message: "" },
    ],
    [
      "not answered",
      async () => {
        relay.message({ type: "timeout" });
        await settle();
      },
      { reason: "noanswer", message: "" },
    ],
    [
      "broken",
      async () => {
        relay.message({ type: "refused" });
        await settle();
      },
      { reason: "error", message: "The request was refused." },
    ],
  ])("shows on the page that it was %s", async (_name, end, expected) => {
    const pairing = await paired();
    await box();
    await fill(pairing);
    await end(pairing);
    const ended = {
      kind: "ended",
      phoneId: pairing.id,
      phoneName: "Pixel",
      want: "login",
      ...expected,
    };
    expect(last()?.view?.state).toEqual(ended);
    expect(await state.getState()).toEqual({ kind: "idle" });
    // Also after a reload, until it is closed.
    expect((await box()).view?.state).toEqual(ended);
    expect(kind((await box(OTHER_TAB)).view)).toBe("menu");
    expect(kind((await fromPage({ type: "drop:dismiss" })).view)).toBe("menu");
    expect(kind((await box()).view)).toBe("menu");
  });

  it("drops the end after a while", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const pairing = await paired();
    await fill(pairing);
    await answer(pairing, { status: "denied" });
    vi.setSystemTime(Date.now() + 120_001);
    expect(kind((await box()).view)).toBe("menu");
  });

  it("shows why it could not be sent, without touching the popup", async () => {
    const pairing = await paired();
    await box();
    relay.postError = new Error("down");
    const reply = await fill(pairing);
    expect(reply.view?.state).toEqual({
      kind: "ended",
      reason: "error",
      phoneId: pairing.id,
      phoneName: "Pixel",
      message: "Could not reach the relay.",
      want: "login",
    });
    expect(await state.getState()).toEqual({ kind: "idle" });
  });

  it("remembers that a code was asked for, however it ended", async () => {
    const pairing = await paired();
    await box();
    await fill(pairing, "code");
    await answer(pairing, { status: "denied" });
    expect(last()?.view?.state).toMatchObject({ want: "code" });
    relay.postError = new Error("down");
    expect((await fill(pairing, "code")).view?.state).toMatchObject({
      reason: "error",
      want: "code",
    });
  });

  it("can be cancelled by its own page only", async () => {
    const pairing = await paired();
    await box();
    await box(OTHER_TAB);
    await fill(pairing);
    await fromPage({ type: "drop:cancel" }, OTHER_TAB);
    await fromPage({ type: "drop:cancel" }, TAB, "https://other.test/");
    expect((await state.getState()).kind).toBe("waiting");
    const reply = await fromPage({ type: "drop:cancel" });
    expect(reply.view).toMatchObject({ state: { kind: "menu" }, busy: false });
    expect(await state.getState()).toEqual({ kind: "idle" });
    expect(relay.deleted).toHaveLength(1);
    expect(to(TAB).some((m) => m.filled)).toBe(false);
  });

  it("is cancelled when its tab closes", async () => {
    const pairing = await paired();
    await box();
    await fill(pairing);
    tabs.delete(TAB);
    removedTabs.emit(TAB);
    await settle();
    expect(await state.getState()).toEqual({ kind: "idle" });
    expect(session.data.dropPages).toBeUndefined();
    expect(session.data.dropEnded).toBeUndefined();
  });

  it("is in the popup too, which can cancel it", async () => {
    const pairing = await paired();
    await box();
    await fill(pairing);
    expect((await popup({ type: "view" })).state.kind).toBe("waiting");
    await popup({ type: "cancel" });
    expect(last()?.view?.state.kind).toBe("menu");
  });
});

describe("another tab and another origin", () => {
  it("learn nothing of the request but that one waits", async () => {
    const pairing = await paired();
    await box();
    await box(OTHER_TAB);
    await fill(pairing);
    const { number } = (await state.getState()) as { number: number };
    expect(last(OTHER_TAB)?.view).toEqual({
      phones: [{ id: pairing.id, name: "Pixel" }],
      state: { kind: "menu" },
      busy: true,
    });
    await answer(pairing, { status: "denied" });
    for (const message of to(OTHER_TAB)) {
      expect(message.view?.state.kind).toBe("menu");
      expect(JSON.stringify(message)).not.toContain(`"number":${number}`);
    }
  });

  it("gets nothing once the tab has moved", async () => {
    const pairing = await paired();
    await box();
    await fill(pairing);
    tabs.set(TAB, "https://other.test/");
    const moved = await box();
    expect(moved.view).toMatchObject({ state: { kind: "menu" }, busy: true });
    sent = [];
    await approve(pairing);
    expect(sent.filter((s) => s.message.filled)).toEqual([]);
    expect(to(TAB).every((m) => kind(m.view) === "menu")).toBe(true);
    expect(scripts.filter((s) => s.args[0] !== null)).toEqual([]);
    expect(await state.getState()).toEqual({ kind: "idle" });
    expect((await box()).view).toMatchObject({ state: { kind: "menu" } });
  });

  it("is not sent a push at all", async () => {
    const pairing = await paired();
    await box();
    tabs.set(TAB, "https://other.test/");
    sent = [];
    await paired("iQOO", 2);
    expect(to(TAB)).toEqual([]);
    expect(pairing).toBeTruthy();
  });
});

describe("a restarted service worker", () => {
  it("carries a dropdown's request to its end", async () => {
    const pairing = await paired();
    await box();
    await fill(pairing);
    sent = [];
    await startWorker();
    expect((await box()).view?.state.kind).toBe("waiting");
    await approve(pairing);
    expect(to(TAB).some((m) => m.filled)).toBe(true);
    expect(await state.getState()).toEqual({ kind: "idle" });
  });

  it("ends one that expired while it slept", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const pairing = await paired();
    await box();
    await fill(pairing);
    vi.setSystemTime(Date.now() + 10 * 60_000);
    sent = [];
    await startWorker();
    expect(last()?.view?.state).toMatchObject({
      kind: "ended",
      reason: "noanswer",
    });
    expect(await state.getState()).toEqual({ kind: "idle" });
  });
});

describe("the popup's own requests", () => {
  it("behave as before and only make the dropdown busy", async () => {
    const pairing = await paired();
    await box();
    await popup({ type: "fill" });
    expect(await state.getState()).not.toHaveProperty("box");
    expect(last()?.view).toMatchObject({
      state: { kind: "menu" },
      busy: true,
    });
    await approve(pairing);
    expect(sent.some((s) => s.message.filled)).toBe(false);
    expect((await state.getState()).kind).toBe("filled");
    expect((await popup({ type: "view" })).state.kind).toBe("filled");
  });

  it("keep their result until the popup shows it", async () => {
    const pairing = await paired();
    await box();
    await popup({ type: "fill" });
    await answer(pairing, { status: "denied" });
    expect((await state.getState()).kind).toBe("denied");
    expect(kind(last()?.view)).toBe("menu");
  });

  it("replace a dropdown's request in the same tab", async () => {
    const pairing = await paired();
    await box();
    await fill(pairing);
    await popup({ type: "fill" });
    expect(last()?.view).toMatchObject({
      state: { kind: "menu" },
      busy: true,
    });
    await approve(pairing);
    expect((await state.getState()).kind).toBe("filled");
  });
});

describe("a password held for the next page", () => {
  async function held() {
    const pairing = await paired();
    page = "identifier";
    await box();
    await fill(pairing);
    await approve(pairing);
    expect(to(TAB).some((m) => m.filled)).toBe(true);
    expect(controller.hasHeldPassword()).toBe(true);
    scripts = [];
  }
  const open = (kindOfBox = "login", tabId = TAB) =>
    fromPage({ type: "drop:open", box: kindOfBox }, tabId);

  it("is filled when the dropdown opens there, once", async () => {
    await held();
    page = "login";
    expect((await open()).filled).toBe(true);
    expect(scripts.at(-1)?.args[0]).toEqual({ password: PASSWORD });
    expect(await state.getState()).toEqual({ kind: "idle" });
    expect((await open()).filled).toBeUndefined();
  });

  it("is filled on a box for a password or a code too", async () => {
    await held();
    page = "login";
    expect((await open("login-or-code")).filled).toBe(true);
    expect(scripts.at(-1)?.args[0]).toEqual({ password: PASSWORD });
  });

  it.each<[string, () => Promise<DropReply>]>([
    ["a new-password box", () => open("new-password")],
    ["a code box", () => open("code")],
    ["another tab", () => open("login", OTHER_TAB)],
    [
      "a sign-up page",
      () => {
        page = "signup";
        return open();
      },
    ],
    [
      "another origin",
      () => {
        tabs.set(TAB, "https://evil.test/");
        return open();
      },
    ],
  ])("is not filled for %s", async (_name, ask) => {
    await held();
    page = "login";
    expect((await ask()).filled).toBeUndefined();
    expect(
      scripts.filter((s) => s.name === "scanLoginForm" && s.args[0]),
    ).toEqual([]);
  });
});

describe("a generated password", () => {
  const use = () => fromPage({ type: "drop:use", password: PASSWORD });

  it("is made with the popup's options", async () => {
    await paired();
    await local.set({
      generatorOptions: { mode: "chars", chars: { length: 31 } },
    });
    const reply = (await fromPage({ type: "drop:generate" })) as unknown;
    expect((reply as { password: string }).password).toHaveLength(31);
  });

  it("is filled into the sender's page and kept as not saved", async () => {
    await paired();
    page = "signup";
    activeTab = OTHER_TAB;
    const reply = await use();
    expect(reply.filled).toBe(true);
    expect(kind(reply.view)).toBe("menu");
    expect(scripts.every((s) => s.tabId === TAB)).toBe(true);
    expect((await popup({ type: "view" })).pending).toMatchObject([
      { origin: ORIGIN },
    ]);
    expect(await state.getState()).toEqual({ kind: "idle" });
    expect(JSON.stringify(local.data)).not.toContain(PASSWORD);
    expect(JSON.stringify(reply)).not.toContain(PASSWORD);
  });

  it("says why when there is no field for it", async () => {
    await paired();
    const reply = await use();
    expect(reply.filled).toBeUndefined();
    expect(reply.view?.state).toEqual({
      kind: "ended",
      reason: "error",
      phoneId: "",
      phoneName: "",
      message: "No new-password field on this page.",
    });
    expect((await popup({ type: "view" })).pending).toEqual([]);
    expect(await state.getState()).toEqual({ kind: "idle" });
  });

  it("is not used while a request waits", async () => {
    const pairing = await paired();
    await fill(pairing, "login", OTHER_TAB);
    page = "signup";
    const reply = await use();
    expect(reply.filled).toBeUndefined();
    expect(reply.view?.busy).toBe(true);
    expect(scripts).toEqual([]);
  });
});

describe("a page that does not answer", () => {
  /** TAB's page is busy or shows an alert; the result makes its messages fail. */
  function stick() {
    const waiting: ((error: Error) => void)[] = [];
    chrome.tabs.sendMessage = ((tabId: number, message: DropUpdate) => {
      sent.push({ tabId, message });
      return tabId === TAB
        ? new Promise((_resolve, reject) => waiting.push(reject))
        : Promise.resolve();
    }) as typeof chrome.tabs.sendMessage;
    return async () => {
      for (const reject of waiting.splice(0)) {
        reject(new Error("no receiving end"));
      }
      await settle();
    };
  }

  async function oneStuck() {
    const pairing = await paired();
    await box();
    await box(OTHER_TAB);
    sent = [];
    return { pairing, fail: stick() };
  }

  it("holds up no other tab, and is dropped once it is gone", async () => {
    const { pairing, fail } = await oneStuck();
    await paired("iQOO", 2);
    expect(to(TAB)).not.toEqual([]);
    expect(last(OTHER_TAB)?.view?.phones).toHaveLength(2);
    expect((await box(OTHER_TAB)).view?.phones).toHaveLength(2);
    await fill(pairing, "login", OTHER_TAB);
    await answer(pairing, { status: "denied" });
    expect(kind(last(OTHER_TAB)?.view)).toBe("ended");
    expect(await state.getState()).toEqual({ kind: "idle" });

    await fail();
    expect(session.data.dropPages).toEqual({ [OTHER_TAB]: ORIGIN });
    sent = [];
    await paired("Nothing", 3);
    expect(to(TAB)).toEqual([]);
    expect(to(OTHER_TAB)).not.toEqual([]);
  });

  it("is told of its own fill in order, and the request still ends", async () => {
    const { pairing } = await oneStuck();
    await fill(pairing);
    sent = [];
    await approve(pairing);
    expect(to(TAB)[0].filled).toBe(true);
    expect(to(TAB).length).toBeGreaterThan(1);
    expect(await state.getState()).toEqual({ kind: "idle" });
  });

  it("stays when the tab has another origin's page by then", async () => {
    const { fail } = await oneStuck();
    await paired("iQOO", 2);
    tabs.set(TAB, "https://other.test/");
    await box();
    await fail();
    expect(session.data.dropPages).toMatchObject({
      [TAB]: "https://other.test",
    });
  });
});

describe("switching off, hiding and unpairing", () => {
  async function twoOpen() {
    const pairing = await paired();
    await box();
    await box(OTHER_TAB);
    sent = [];
    return pairing;
  }
  const gone = { type: "drop:update", view: null };

  it("removes the dropdowns when the switch goes off", async () => {
    await twoOpen();
    expect(registered.map((s) => s.id)).toContain("boxes");
    await local.set({ showInBoxes: false });
    await settle();
    expect(last(TAB)).toEqual(gone);
    expect(last(OTHER_TAB)).toEqual(gone);
    expect(registered.map((s) => s.id)).toEqual(["save"]);
    expect((await popup({ type: "view" })).showInBoxes).toBe(false);
  });

  it("removes them when site access is taken away", async () => {
    await twoOpen();
    access = false;
    permissionsRemoved.emit({});
    await settle();
    expect(last(TAB)).toEqual(gone);
  });

  it("hides a site by its host, on all its pages", async () => {
    await twoOpen();
    tabs.set(OTHER_TAB, "https://other.test/");
    await box(OTHER_TAB);
    tabs.set(7, `${ORIGIN}/third`);
    await box(7);
    sent = [];
    expect(await fromPage({ type: "drop:hide" })).toEqual({ view: null });
    expect(last(7)).toEqual(gone);
    expect(last(OTHER_TAB)?.view).not.toBeNull();
    expect((await popup({ type: "view" })).hiddenOn).toEqual(["example.com"]);
    expect(await box()).toEqual({ view: null });
  });

  it("removes them when the last phone goes, and lists the rest before", async () => {
    const first = await twoOpen();
    const second = await paired("iQOO", 2);
    expect(last()?.view?.phones).toHaveLength(2);
    await popup({ type: "unpair", id: second.id });
    expect(last()?.view?.phones).toHaveLength(1);
    await popup({ type: "unpair", id: first.id });
    expect(last(TAB)).toEqual(gone);
    expect(last(OTHER_TAB)).toEqual(gone);
  });
});
