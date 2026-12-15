import { sealAnswer } from "@zarkey/protocol";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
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

import {
  hasHeldPassword,
  probe,
  startFill,
  tabClosed,
  tabNavigated,
  unpair,
  view,
} from "./controller.ts";
import { addPairing, getState } from "./state.ts";

const PASSWORD = "correct horse battery staple";
let tabUrl: string;
let page: "identifier" | "password" | "plain";
const scripts: { name: string; args: unknown[] }[] = [];

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
  posts.length = 0;
  scripts.length = 0;
  tabUrl = "https://accounts.example.com/identifier";
  page = "identifier";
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
        const name = inject.func.name;
        scripts.push({ name, args: inject.args });
        if (name === "scanLoginForm") {
          const fill = inject.args[0] as { password: string } | null;
          return [
            {
              result: {
                hasPassword: page === "password",
                usernameFilled: false,
                passwordFilled: page === "password" && fill !== null,
              },
            },
          ];
        }
        if (name === "scanIdentifierForm") {
          const isIdentifierPage = page === "identifier";
          return [
            {
              result: {
                isIdentifierPage,
                filled: isIdentifierPage && inject.args[0] !== null,
                isEmail: true,
              },
            },
          ];
        }
        return [{ result: { isCodePage: false, filled: false } }];
      },
    },
  });
});

afterEach(() => {
  vi.useRealTimers();
});

/** Answers a login request on the identifier page, as the phone would. */
async function answerOnIdentifierPage(): Promise<void> {
  const pairing = makePairing("Pixel");
  await addPairing(pairing);
  await startFill();
  const { q } = posts[0].body as { q: string };
  const ans = sealAnswer(pairing.record, q, {
    status: "approved",
    username: "alex@example.com",
    password: PASSWORD,
  });
  onMessage({ type: "answer", env: ans.env });
  await vi.waitFor(async () => {
    expect((await getState()).kind).toBe("filled");
  });
}

describe("probe", () => {
  it("calls a page with an email field and no password an identifier page", async () => {
    expect(await probe()).toEqual({
      status: "identifier",
      origin: "https://accounts.example.com",
    });
  });
});

describe("login answered on an identifier page", () => {
  it("fills the username only, holds the password and shows Email filled", async () => {
    await answerOnIdentifierPage();
    expect(
      scripts.some((s) => s.name === "scanIdentifierForm" && s.args[0]),
    ).toBe(true);
    const state = await getState();
    expect(state).toEqual({
      kind: "filled",
      origin: "https://accounts.example.com",
      username: "alex@example.com",
      identifier: "email",
      tabId: 1,
    });
    expect(hasHeldPassword()).toBe(true);
    // The password is in no storage area.
    const dump = JSON.stringify([
      (chrome.storage.session as unknown as ReturnType<typeof memoryArea>).data,
      (chrome.storage.local as unknown as ReturnType<typeof memoryArea>).data,
    ]);
    expect(dump).not.toContain(PASSWORD);
  });
});

describe("held password on the next page", () => {
  it("fills at once on the same tab and origin, once, with no request", async () => {
    await answerOnIdentifierPage();
    await view(); // the one-shot result is shown
    const asked = posts.length;
    tabUrl = "https://accounts.example.com/password";
    page = "password";
    expect(await probe()).toEqual({
      status: "filled",
      origin: "https://accounts.example.com",
    });
    expect(scripts.at(-1)?.args[0]).toEqual({ password: PASSWORD });
    expect(posts.length).toBe(asked);
    expect(await getState()).toEqual({
      kind: "filled",
      origin: "https://accounts.example.com",
      username: "alex@example.com",
      tabId: 1,
    });
    expect(hasHeldPassword()).toBe(false);
    // Used once: the next probe offers the phone again.
    expect((await probe()).status).toBe("login");
  });

  it("is refused on another origin", async () => {
    await answerOnIdentifierPage();
    tabUrl = "https://evil.test/password";
    page = "password";
    scripts.length = 0;
    expect((await probe()).status).toBe("login");
    expect(scripts.some((s) => s.name === "scanLoginForm" && s.args[0])).toBe(
      false,
    );
  });

  it("expires after two minutes", async () => {
    await answerOnIdentifierPage();
    await vi.advanceTimersByTimeAsync(120_000);
    expect(hasHeldPassword()).toBe(false);
    tabUrl = "https://accounts.example.com/password";
    page = "password";
    expect((await probe()).status).toBe("login");
  });

  it("is refused after two minutes even if the timer did not run", async () => {
    await answerOnIdentifierPage();
    vi.setSystemTime(Date.now() + 120_001);
    tabUrl = "https://accounts.example.com/password";
    page = "password";
    expect((await probe()).status).toBe("login");
    expect(hasHeldPassword()).toBe(false);
  });

  it("is dropped when the tab closes", async () => {
    await answerOnIdentifierPage();
    await tabClosed(2);
    expect(hasHeldPassword()).toBe(true);
    await tabClosed(1);
    expect(hasHeldPassword()).toBe(false);
  });

  it("is dropped when the tab goes to another origin, not on the same one", async () => {
    await answerOnIdentifierPage();
    await tabNavigated(1, "https://accounts.example.com/password");
    expect(hasHeldPassword()).toBe(true);
    await tabNavigated(1, "https://other.test/");
    expect(hasHeldPassword()).toBe(false);
  });

  it("is dropped when the phone is unpaired", async () => {
    await answerOnIdentifierPage();
    const stored = (await chrome.storage.local.get("pairings")) as {
      pairings: { id: string }[];
    };
    await unpair(stored.pairings[0].id);
    expect(hasHeldPassword()).toBe(false);
  });

  it("is dropped when another fill starts", async () => {
    await answerOnIdentifierPage();
    await startFill();
    expect(hasHeldPassword()).toBe(false);
  });
});
