import { phoneOpenRequest, sealAnswer } from "@zarkey/protocol";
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
let typed: string;
let fillOk: boolean;
const scripts: { name: string; args: unknown[] }[] = [];

beforeEach(() => {
  posts.length = 0;
  scripts.length = 0;
  tabUrl = "https://github.com/signup";
  typed = "";
  fillOk = true;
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
        if (inject.func.name === "scanSignupForm") {
          return [
            {
              result: {
                isSignup: true,
                username: typed,
                passwordFilled: inject.args[0] !== null && fillOk,
                usernameFilled: false,
              },
            },
          ];
        }
        return [{ result: {} }];
      },
    },
  });
});

async function ask() {
  const pairing = makePairing("Pixel");
  await addPairing(pairing);
  await startFill("signup");
  const { q, env } = posts[0].body as { q: string; env: never };
  return { pairing, q, env };
}

describe("sign-up request", () => {
  it("probes a sign-up page before any login check", async () => {
    expect(await probe()).toEqual({
      status: "signup",
      origin: "https://github.com",
    });
    expect(scripts.map((s) => s.name)).toEqual(["scanSignupForm"]);
  });

  it("sends the typed username and shows the waiting state", async () => {
    typed = "me@example.com";
    const { pairing, q, env } = await ask();
    const req = phoneOpenRequest(pairing.record, q, env);
    expect(req.kind).toBe("signup");
    expect(req.username).toBe("me@example.com");
    const state = (await view()).state;
    expect(state.kind === "waiting" && state.want).toBe("signup");
  });

  it("sends no username when nothing was typed", async () => {
    const { pairing, q, env } = await ask();
    const req = phoneOpenRequest(pairing.record, q, env);
    expect(req.kind).toBe("signup");
    expect(req.username).toBeUndefined();
  });

  it("fills the page on a created answer and ends in a one-shot Login created", async () => {
    const { pairing, q } = await ask();
    const ans = sealAnswer(pairing.record, q, {
      status: "created",
      username: "zk-new-user",
      password: "s3cret",
    });
    onMessage({ type: "answer", env: ans.env });
    await vi.waitFor(async () => {
      expect((await getState()).kind).toBe("filled");
    });
    expect(scripts.at(-1)).toEqual({
      name: "scanSignupForm",
      args: [{ username: "zk-new-user", password: "s3cret" }],
    });
    const state = await getState();
    expect(state).toEqual({
      kind: "filled",
      origin: "https://github.com",
      username: "zk-new-user",
      created: true,
      tabId: 1,
    });
    expect(JSON.stringify(state)).not.toContain("s3cret");
    expect((await view()).state.kind).toBe("filled");
    expect((await getState()).kind).toBe("idle");
  });

  it("does not fill when the page changed origin", async () => {
    const { pairing, q } = await ask();
    tabUrl = "https://evil.test/signup";
    const ans = sealAnswer(pairing.record, q, {
      status: "created",
      username: "u",
      password: "p",
    });
    onMessage({ type: "answer", env: ans.env });
    await vi.waitFor(async () => {
      expect((await getState()).kind).toBe("error");
    });
    expect(scripts.some((s) => s.args[0] !== null)).toBe(false);
  });

  it("reports an error when no sign-up form takes the password", async () => {
    const { pairing, q } = await ask();
    fillOk = false;
    const ans = sealAnswer(pairing.record, q, {
      status: "created",
      username: "u",
      password: "p",
    });
    onMessage({ type: "answer", env: ans.env });
    await vi.waitFor(async () => {
      expect((await getState()).kind).toBe("error");
    });
  });

  it("does not use a login answer for a sign-up request", async () => {
    const { pairing, q } = await ask();
    const ans = sealAnswer(pairing.record, q, {
      status: "approved",
      username: "a",
      password: "b",
    });
    onMessage({ type: "answer", env: ans.env });
    await vi.waitFor(async () => {
      expect((await getState()).kind).toBe("error");
    });
    expect(scripts.some((s) => s.args[0] !== null)).toBe(false);
  });
});
