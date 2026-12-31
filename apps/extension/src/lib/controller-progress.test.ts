import { sealAnswer, sealProgress } from "@zarkey/protocol";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeScripting, makePairing, memoryArea } from "./test-utils.ts";

const posts: { body: Record<string, unknown> }[] = [];
let onMessage: (message: { type: string; env?: unknown }) => void = () => {};

vi.mock("./relay.ts", () => ({
  RelayHttpError: class extends Error {},
  postJson: async (
    _base: string,
    _path: string,
    body: Record<string, unknown>,
  ) => {
    posts.push({ body });
  },
  deleteJson: async () => {},
  openWait: (_base: string, _path: string, handler: typeof onMessage) => {
    onMessage = handler;
    return { close() {} };
  },
}));

import { cancel, resume, startFill, view } from "./controller.ts";
import { addPairing, getState } from "./state.ts";

const scripts: unknown[] = [];

beforeEach(async () => {
  await cancel().catch(() => {});
  posts.length = 0;
  scripts.length = 0;
  vi.stubGlobal("chrome", {
    storage: { session: memoryArea(), local: memoryArea() },
    tabs: {
      query: async () => [{ id: 1, url: "https://github.com/login" }],
      get: async () => ({ id: 1, url: "https://github.com/login" }),
    },
    scripting: {
      executeScript: fakeScripting((name, args) => {
        scripts.push({ name, args });
        return { passwordFilled: true };
      }),
    },
  });
});

async function ask() {
  const pairing = makePairing("Pixel");
  await addPairing(pairing);
  await startFill();
  const { q } = posts[0].body as { q: string };
  const progress = sealProgress(pairing.record, q, { status: "matched" }).env;
  return { pairing, q, progress };
}

const settle = () => new Promise((r) => setTimeout(r, 0));

describe("a progress message", () => {
  it("marks the waiting request and changes nothing else", async () => {
    const { progress } = await ask();
    const before = await getState();
    onMessage({ type: "progress", env: progress });
    await settle();
    expect(await getState()).toEqual({ ...before, matched: true });
    expect((await view()).state).toMatchObject({ matched: true });
    expect(scripts).toEqual([]);
  });

  it("is ignored when it does not open", async () => {
    const { pairing, q } = await ask();
    const answer = sealAnswer(pairing.record, q, { status: "denied" }).env;
    const other = sealProgress(makePairing("Other").record, q, {
      status: "matched",
    }).env;
    for (const env of [answer, other, "nonsense"]) {
      onMessage({ type: "progress", env });
    }
    await settle();
    const state = await getState();
    expect(state.kind).toBe("waiting");
    expect(state).not.toHaveProperty("matched");
  });

  it("does not bring back a request that was cancelled meanwhile", async () => {
    const { progress } = await ask();
    onMessage({ type: "progress", env: progress });
    await cancel();
    await settle();
    expect((await getState()).kind).toBe("idle");
  });

  it("does not stop the answer, and does not undo it", async () => {
    const { pairing, q, progress } = await ask();
    const answer = sealAnswer(pairing.record, q, {
      status: "approved",
      username: "a",
      password: "b",
    }).env;
    onMessage({ type: "progress", env: progress });
    onMessage({ type: "answer", env: answer });
    await vi.waitFor(async () => {
      expect((await getState()).kind).toBe("filled");
    });
  });

  it("keeps the mark over a service worker restart", async () => {
    const { progress } = await ask();
    onMessage({ type: "progress", env: progress });
    await settle();
    await resume();
    expect(await getState()).toMatchObject({
      kind: "waiting",
      matched: true,
    });
  });
});
