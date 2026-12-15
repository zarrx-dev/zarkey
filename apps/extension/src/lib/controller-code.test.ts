import {
  extensionOpenAnswer,
  phoneOpenRequest,
  sealAnswer,
} from "@zarkey/protocol";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { makePairing, memoryArea } from "./test-utils.ts";

const posts: { path: string; body: Record<string, unknown> }[] = [];
let onMessage: (message: { type: string; env?: unknown }) => void = () => {};

vi.mock("./relay.ts", () => ({
  RelayHttpError: class extends Error {},
  postJson: async (
    _base: string,
    path: string,
    body: Record<string, unknown>,
  ) => {
    posts.push({ path, body });
  },
  deleteJson: async () => {},
  openWait: (_base: string, _path: string, handler: typeof onMessage) => {
    onMessage = handler;
    return { close() {} };
  },
}));

import { probe, startFill, view } from "./controller.ts";
import { addPairing, getState } from "./state.ts";

let tabUrl: string;
const scripts: { name: string; args: unknown[] }[] = [];
let scanResult: unknown;

beforeEach(async () => {
  posts.length = 0;
  scripts.length = 0;
  tabUrl = "https://github.com/sessions/two-factor";
  scanResult = { isCodePage: true, filled: true };
  vi.stubGlobal("chrome", {
    storage: { session: memoryArea(), local: memoryArea() },
    tabs: {
      query: async () => [{ id: 1, url: tabUrl }],
      get: async () => ({ id: 1, url: tabUrl }),
    },
    scripting: {
      executeScript: async (inject: {
        func: { name: string };
        args: unknown[];
      }) => {
        scripts.push({ name: inject.func.name, args: inject.args });
        if (inject.func.name === "scanLoginForm") {
          return [{ result: { hasPassword: false } }];
        }
        return [{ result: scanResult }];
      },
    },
  });
});

async function ask(want?: "login" | "code") {
  const pairing = makePairing("Pixel");
  await addPairing(pairing);
  await startFill(want);
  const { q, env } = posts[0].body as { q: string; env: never };
  return { pairing, q, env };
}

describe("code request", () => {
  it("probes a code page when there is no password field", async () => {
    expect(await probe()).toEqual({
      status: "code",
      origin: "https://github.com",
    });
  });

  it("sends a code request and shows the waiting state for it", async () => {
    const { pairing, q, env } = await ask("code");
    expect(phoneOpenRequest(pairing.record, q, env).kind).toBe("code");
    const state = (await view()).state;
    expect(state.kind === "waiting" && state.want).toBe("code");
  });

  it("still sends a login request by default", async () => {
    const { pairing, q, env } = await ask();
    expect(phoneOpenRequest(pairing.record, q, env).kind).toBe("login");
  });

  it("fills the code on a code answer and ends in a one-shot Code filled", async () => {
    const { pairing, q } = await ask("code");
    const ans = sealAnswer(pairing.record, q, {
      status: "code",
      code: "482913",
    });
    onMessage({ type: "answer", env: ans.env });
    await vi.waitFor(async () => {
      expect((await getState()).kind).toBe("filled");
    });
    expect(scripts.at(-1)).toEqual({ name: "scanCodeForm", args: ["482913"] });
    expect(await getState()).toEqual({
      kind: "filled",
      origin: "https://github.com",
      code: true,
      tabId: 1,
    });
    expect((await view()).state.kind).toBe("filled");
    expect((await getState()).kind).toBe("idle");
  });

  it("does not fill when the page changed origin", async () => {
    const { pairing, q } = await ask("code");
    tabUrl = "https://evil.test/";
    const ans = sealAnswer(pairing.record, q, {
      status: "code",
      code: "482913",
    });
    onMessage({ type: "answer", env: ans.env });
    await vi.waitFor(async () => {
      expect((await getState()).kind).toBe("error");
    });
    expect(scripts.some((s) => s.name === "scanCodeForm" && s.args[0])).toBe(
      false,
    );
  });

  it("does not use a login answer for a code request", async () => {
    const { pairing, q } = await ask("code");
    const ans = sealAnswer(pairing.record, q, {
      status: "approved",
      username: "a",
      password: "b",
    });
    onMessage({ type: "answer", env: ans.env });
    await vi.waitFor(async () => {
      expect((await getState()).kind).toBe("error");
    });
    expect(scripts.some((s) => s.name === "scanLoginForm" && s.args[0])).toBe(
      false,
    );
  });

  it("reports an error when no code field takes the code", async () => {
    const { pairing, q } = await ask("code");
    scanResult = { isCodePage: false, filled: false };
    const ans = sealAnswer(pairing.record, q, {
      status: "code",
      code: "482913",
    });
    onMessage({ type: "answer", env: ans.env });
    await vi.waitFor(async () => {
      expect((await getState()).kind).toBe("error");
    });
  });
});

void extensionOpenAnswer;
