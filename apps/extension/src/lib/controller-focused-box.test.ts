import { sealAnswer } from "@zarkey/protocol";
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

import { hasHeldPassword, probe, startFill, view } from "./controller.ts";
import { addPairing, getState } from "./state.ts";

let boxFocused: boolean;
const scripts: { name: string; args: unknown[] }[] = [];

beforeEach(() => {
  posts.length = 0;
  scripts.length = 0;
  boxFocused = true;
  vi.stubGlobal("chrome", {
    storage: { session: memoryArea(), local: memoryArea() },
    tabs: {
      query: async () => [{ id: 1, url: "https://ovh.com/auth" }],
      get: async () => ({ id: 1, url: "https://ovh.com/auth" }),
    },
    scripting: {
      executeScript: async (inject: {
        func: { name: string };
        args: unknown[];
      }) => {
        const name = inject.func.name;
        scripts.push({ name, args: inject.args });
        if (name === "scanFocusedBox") {
          return [
            {
              result: {
                isBox: boxFocused,
                filled: boxFocused && !!inject.args[0],
              },
            },
          ];
        }
        if (name === "scanSignupForm") {
          return [{ result: { isSignup: false } }];
        }
        if (name === "scanLoginForm") {
          return [{ result: { hasPassword: false, passwordFilled: false } }];
        }
        if (name === "scanIdentifierForm") {
          return [{ result: { isIdentifierPage: false, filled: false } }];
        }
        return [{ result: { isCodePage: false, filled: false } }];
      },
    },
  });
});

async function ask(want?: "login" | "code") {
  const pairing = makePairing("Pixel");
  await addPairing(pairing);
  await startFill(want);
  const { q } = posts[0].body as { q: string };
  return { pairing, q };
}

describe("unrecognised box", () => {
  it("is probed when nothing is recognised and a box has the cursor", async () => {
    expect(await probe()).toEqual({
      status: "unrecognised-box",
      origin: "https://ovh.com",
    });
  });

  it("stays No login form when no box has the cursor or a password box shows", async () => {
    boxFocused = false;
    expect(await probe()).toEqual({
      status: "no-login",
      origin: "https://ovh.com",
    });
  });

  it("writes the code into the focused box when no code field is recognised", async () => {
    const { pairing, q } = await ask("code");
    const ans = sealAnswer(pairing.record, q, {
      status: "code",
      code: "482913",
    });
    onMessage({ type: "answer", env: ans.env });
    await vi.waitFor(async () => {
      expect((await getState()).kind).toBe("filled");
    });
    expect(scripts.at(-1)).toEqual({
      name: "scanFocusedBox",
      args: ["482913"],
    });
    expect(await getState()).toEqual({
      kind: "filled",
      origin: "https://ovh.com",
      code: true,
      tabId: 1,
    });
  });

  it("reports an error when the box lost the cursor before the code arrived", async () => {
    const { pairing, q } = await ask("code");
    boxFocused = false;
    const ans = sealAnswer(pairing.record, q, {
      status: "code",
      code: "482913",
    });
    onMessage({ type: "answer", env: ans.env });
    await vi.waitFor(async () => {
      expect((await getState()).kind).toBe("error");
    });
  });

  it("writes the username into the focused box and holds the password", async () => {
    const { pairing, q } = await ask();
    const ans = sealAnswer(pairing.record, q, {
      status: "approved",
      username: "alex@example.com",
      password: "hunter2 hunter2",
    });
    onMessage({ type: "answer", env: ans.env });
    await vi.waitFor(async () => {
      expect((await getState()).kind).toBe("filled");
    });
    expect(scripts.at(-1)).toEqual({
      name: "scanFocusedBox",
      args: ["alex@example.com"],
    });
    expect(await getState()).toEqual({
      kind: "filled",
      origin: "https://ovh.com",
      username: "alex@example.com",
      identifier: "email",
      tabId: 1,
    });
    expect(hasHeldPassword()).toBe(true);
    void view;
  });

  it("calls a username without @ a username", async () => {
    const { pairing, q } = await ask();
    const ans = sealAnswer(pairing.record, q, {
      status: "approved",
      username: "alex42",
      password: "hunter2 hunter2",
    });
    onMessage({ type: "answer", env: ans.env });
    await vi.waitFor(async () => {
      expect((await getState()).kind).toBe("filled");
    });
    const state = await getState();
    expect(state.kind === "filled" && state.identifier).toBe("username");
  });

  it("holds nothing and errors when no box has the cursor at fill time", async () => {
    const { pairing, q } = await ask();
    boxFocused = false;
    const ans = sealAnswer(pairing.record, q, {
      status: "approved",
      username: "alex42",
      password: "hunter2 hunter2",
    });
    onMessage({ type: "answer", env: ans.env });
    await vi.waitFor(async () => {
      expect((await getState()).kind).toBe("error");
    });
    expect(hasHeldPassword()).toBe(false);
  });
});
