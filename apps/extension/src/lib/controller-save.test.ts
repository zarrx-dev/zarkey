import {
  type Answer,
  phoneOpenRequest,
  sealAnswer,
  sealProgress,
} from "@zarkey/protocol";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeScripting, makePairing, memoryArea } from "./test-utils.ts";

const posts: { path: string; body: Record<string, unknown> }[] = [];
const deletes: string[] = [];
let onMessage: (message: { type: string; env?: unknown }) => void = () => {};
let postFails = false;

vi.mock("./relay.ts", () => ({
  RelayHttpError: class extends Error {},
  postJson: async (
    _base: string,
    path: string,
    body: Record<string, unknown>,
  ) => {
    if (postFails) {
      throw new Error("down");
    }
    posts.push({ path, body });
  },
  deleteJson: async (_base: string, path: string) => {
    deletes.push(path);
  },
  openWait: (_base: string, _path: string, handler: typeof onMessage) => {
    onMessage = handler;
    return { close() {} };
  },
}));

import {
  cancel,
  resume,
  startFill,
  startSave,
  tabClosed,
  view,
} from "./controller.ts";
import { addPending, listPending } from "./pending.ts";
import { addPairing, getState } from "./state.ts";

const PASSWORD = "s3cret-generated";
const scripts: unknown[] = [];

beforeEach(async () => {
  await cancel().catch(() => {});
  posts.length = 0;
  deletes.length = 0;
  scripts.length = 0;
  postFails = false;
  vi.stubGlobal("chrome", {
    storage: { session: memoryArea(), local: memoryArea() },
    tabs: {
      query: async () => [{ id: 9, url: "https://elsewhere.test/" }],
      get: async () => {
        throw new Error("no such tab");
      },
    },
    scripting: {
      executeScript: fakeScripting((name, args) => {
        scripts.push({ name, args });
        return {};
      }),
    },
  });
});

async function save(username = "zk-test-alpha") {
  const pairing = makePairing("Pixel");
  await addPairing(pairing);
  const item = await addPending({
    tabId: 1,
    origin: "https://github.com",
    username,
    password: PASSWORD,
    source: "generated",
  });
  await startSave(item.id);
  const { q, env } = posts[0].body as { q: string; env: never };
  const answer = (value: Answer) =>
    onMessage({
      type: "answer",
      env: sealAnswer(pairing.record, q, value).env,
    });
  return { pairing, item, q, env, answer };
}

async function ended(): Promise<void> {
  await vi.waitFor(async () => {
    expect((await getState()).kind).not.toBe("waiting");
  });
}

describe("saving a pending login", () => {
  it("sends a save request and waits without a tab", async () => {
    const { pairing, item, q, env } = await save();
    const request = phoneOpenRequest(pairing.record, q, env);
    expect(request).toMatchObject({
      kind: "save",
      origin: "https://github.com",
      username: "zk-test-alpha",
      password: PASSWORD,
    });
    const shown = await view();
    expect(shown.state).toMatchObject({
      kind: "waiting",
      want: "save",
      itemId: item.id,
    });
    expect(shown.busy).toBe(false);
    expect(JSON.stringify(shown)).not.toContain(PASSWORD);
  });

  it("sends no username when there is none", async () => {
    const { pairing, q, env } = await save("");
    expect(phoneOpenRequest(pairing.record, q, env).username).toBeUndefined();
  });

  it("removes the item on saved and shows it once", async () => {
    const { answer } = await save();
    answer({ status: "saved" });
    await ended();
    expect(await listPending()).toEqual([]);
    const shown = await view();
    expect(shown.state).toEqual({
      kind: "saved",
      origin: "https://github.com",
      username: "zk-test-alpha",
    });
    expect((await view()).state.kind).toBe("idle");
    expect(scripts).toEqual([]);
  });

  it("keeps the item on denied, and sends the same one again", async () => {
    const { pairing, item, answer } = await save();
    answer({ status: "denied" });
    await ended();
    expect((await view()).state).toMatchObject({
      kind: "denied",
      itemId: item.id,
    });
    expect(await listPending()).toHaveLength(1);
    await startSave(item.id);
    const { q, env } = posts[1].body as { q: string; env: never };
    expect(phoneOpenRequest(pairing.record, q, env).password).toBe(PASSWORD);
  });

  it("keeps the item on timeout", async () => {
    const { item } = await save();
    onMessage({ type: "timeout" });
    await ended();
    expect((await view()).state).toMatchObject({
      kind: "timeout",
      want: "save",
      itemId: item.id,
    });
    expect(await listPending()).toHaveLength(1);
  });

  it.each<Answer>([
    { status: "approved", username: "a", password: "b" },
    { status: "code", code: "123456" },
    { status: "created", username: "a", password: "b" },
  ])("treats $status as an error and fills nothing", async (value) => {
    const { item, answer } = await save();
    answer(value);
    await ended();
    expect((await view()).state).toMatchObject({
      kind: "error",
      message: "The answer could not be used.",
      itemId: item.id,
    });
    expect(scripts).toEqual([]);
    expect(await listPending()).toHaveLength(1);
  });

  it("does not accept saved for a login request", async () => {
    const pairing = makePairing("Pixel");
    await addPairing(pairing);
    chrome.tabs.get = (async () => ({
      id: 9,
      url: "https://elsewhere.test/",
    })) as unknown as typeof chrome.tabs.get;
    await startFill();
    const { q } = posts[0].body as { q: string };
    onMessage({
      type: "answer",
      env: sealAnswer(pairing.record, q, { status: "saved" }).env,
    });
    await ended();
    expect((await getState()).kind).toBe("error");
    expect(scripts).toEqual([]);
  });

  it("keeps the item when the relay cannot be reached", async () => {
    await addPairing(makePairing("Pixel"));
    const item = await addPending({
      tabId: 1,
      origin: "https://github.com",
      username: "",
      password: PASSWORD,
      source: "generated",
    });
    postFails = true;
    await startSave(item.id);
    expect(await getState()).toMatchObject({
      kind: "error",
      message: "Could not reach the relay.",
      itemId: item.id,
    });
    expect(await listPending()).toHaveLength(1);
  });

  it("is withdrawn by Cancel, and not by closing a tab", async () => {
    await save();
    await tabClosed(1);
    await tabClosed(9);
    expect((await getState()).kind).toBe("waiting");
    await cancel();
    expect((await getState()).kind).toBe("idle");
    expect(deletes).toEqual(["/v1/requests"]);
    expect(await listPending()).toHaveLength(1);
  });

  it("leaves a request already waiting alone", async () => {
    const { item } = await save();
    await startSave(item.id);
    await startFill();
    expect(posts).toHaveLength(1);
  });

  it("times out after a restart past the deadline", async () => {
    const { item } = await save();
    const state = await getState();
    await cancel();
    await chrome.storage.session.set({
      state: { ...state, deadline: Date.now() - 1 },
    });
    await resume();
    expect(await getState()).toMatchObject({
      kind: "timeout",
      itemId: item.id,
    });
  });

  it("ignores a progress message as far as the item goes", async () => {
    const { pairing, q } = await save();
    onMessage({
      type: "progress",
      env: sealProgress(pairing.record, q, { status: "matched" }).env,
    });
    await vi.waitFor(async () => {
      expect(await getState()).toMatchObject({ matched: true });
    });
    expect(await listPending()).toHaveLength(1);
  });
});
