import { beforeEach, describe, expect, it, vi } from "vitest";
import { makePairing, memoryArea } from "./test-utils.ts";

vi.mock("./relay.ts", () => ({
  RelayHttpError: class extends Error {},
  postJson: async () => {},
  deleteJson: async () => {},
  openWait: () => ({ close() {} }),
}));

import {
  discard,
  pendingPassword,
  probe,
  startFill,
  tabClosed,
  tabNavigated,
  unpair,
  usePassword,
  view,
} from "./controller.ts";
import { listPending } from "./pending.ts";
import { addPairing, getState, setState } from "./state.ts";

let tabId: number;
let tabUrl: string;
let typed: string;
let fillOk: boolean;
/** What the page's new-password field holds. */
let field: string;
const scripts: { name: string; args: unknown[] }[] = [];
/** The pending passwords at the moment the page was filled. */
let listedAtFill: string[] = [];
const badge = vi.fn(async (_details: { text: string }) => {});

beforeEach(() => {
  scripts.length = 0;
  listedAtFill = [];
  badge.mockClear();
  tabId = 1;
  tabUrl = "https://github.com/signup";
  typed = "";
  fillOk = true;
  field = "";
  vi.stubGlobal("chrome", {
    storage: { session: memoryArea(), local: memoryArea() },
    action: {
      setBadgeText: badge,
      setBadgeBackgroundColor: async () => {},
    },
    tabs: { query: async () => [{ id: tabId, url: tabUrl }] },
    scripting: {
      executeScript: async (inject: {
        func: { name: string };
        args: unknown[];
      }) => {
        scripts.push({ name: inject.func.name, args: inject.args });
        if (inject.func.name !== "scanSignupForm") {
          return [{ result: {} }];
        }
        const [fill, known] = inject.args as [
          { password: string } | null,
          string[]?,
        ];
        if (fill) {
          listedAtFill = (await listPending()).map((p) => p.password);
          if (fillOk) {
            field = fill.password;
          }
        }
        return [
          {
            result: {
              isSignup: true,
              username: typed,
              passwordFilled: fill !== null && fillOk,
              usernameFilled: false,
              ...(known ? { held: known.indexOf(field) } : {}),
            },
          },
        ];
      },
    },
  });
});

const passwords = async () => (await listPending()).map((p) => p.password);

describe("using a generated password", () => {
  it("probes a sign-up page before any login check", async () => {
    expect(await probe()).toEqual({
      status: "signup",
      origin: "https://github.com",
    });
    expect(scripts.map((s) => s.name)).toEqual(["scanSignupForm"]);
  });

  it("keeps it first, then fills it, and ends in a one-shot Password filled", async () => {
    typed = "me@example.com";
    await usePassword("s3cret-one");
    expect(listedAtFill).toEqual(["s3cret-one"]);
    expect(scripts.at(-1)?.args).toEqual([
      { username: "", password: "s3cret-one" },
    ]);
    expect(await getState()).toEqual({
      kind: "filled",
      origin: "https://github.com",
      generated: true,
      tabId: 1,
    });
    const [item] = await listPending();
    expect(item).toMatchObject({
      tabId: 1,
      origin: "https://github.com",
      username: "me@example.com",
      source: "generated",
    });
    const shown = await view();
    expect(shown.state.kind).toBe("filled");
    expect(shown.pending).toEqual([
      {
        id: item.id,
        origin: "https://github.com",
        username: "me@example.com",
      },
    ]);
    expect(JSON.stringify(shown)).not.toContain("s3cret-one");
    expect((await view()).state.kind).toBe("idle");
    expect(badge).toHaveBeenLastCalledWith({ text: "1" });
    expect(
      JSON.stringify(await chrome.storage.local.get(undefined)),
    ).not.toContain("s3cret-one");
  });

  it("removes it again when no field took it", async () => {
    fillOk = false;
    await usePassword("s3cret-one");
    expect(await listPending()).toEqual([]);
    expect(await getState()).toMatchObject({
      kind: "error",
      message: "No new-password field on this page.",
      tabId: 1,
    });
  });

  it("replaces the one the field still holds", async () => {
    await usePassword("first-password");
    await usePassword("second-password");
    expect(await passwords()).toEqual(["second-password"]);
  });

  it("keeps both when the field holds something else", async () => {
    await usePassword("first-password");
    field = "";
    await usePassword("second-password");
    expect(await passwords()).toEqual(["first-password", "second-password"]);
  });

  it("keeps both from another tab or site", async () => {
    await usePassword("first-password");
    tabId = 2;
    await usePassword("second-password");
    tabUrl = "https://gitlab.com/signup";
    await usePassword("third-password");
    expect(await passwords()).toEqual([
      "first-password",
      "second-password",
      "third-password",
    ]);
  });

  it("keeps the earlier one when the new one is not taken", async () => {
    await usePassword("first-password");
    fillOk = false;
    await usePassword("second-password");
    expect(await passwords()).toEqual(["first-password"]);
  });

  it("cuts the typed username to 256 characters", async () => {
    typed = "a".repeat(300);
    await usePassword("first-password");
    expect((await listPending())[0].username).toHaveLength(256);
  });

  it("follows the typed username while the form holds the password", async () => {
    await usePassword("first-password");
    typed = "late@example.com";
    await probe();
    expect((await listPending())[0].username).toBe("late@example.com");
    field = "";
    typed = "someone-else";
    await probe();
    expect((await listPending())[0].username).toBe("late@example.com");
  });

  it("does nothing while a request waits, so its state is kept", async () => {
    await addPairing(makePairing("Pixel"));
    await startFill();
    await usePassword("first-password");
    expect((await getState()).kind).toBe("waiting");
    expect(await listPending()).toEqual([]);
  });

  it("stays until discarded, whatever happens to the tab or the pairing", async () => {
    const pairing = makePairing("Pixel");
    await addPairing(pairing);
    await usePassword("first-password");
    await tabNavigated(1, "https://elsewhere.test/");
    await tabClosed(1);
    await unpair(pairing.id);
    await setState({ kind: "idle" });
    const [item] = await listPending();
    expect(await pendingPassword(item.id)).toEqual({
      password: "first-password",
    });
    expect((await view()).pending).toHaveLength(1);
    await discard(item.id);
    expect(await listPending()).toEqual([]);
    expect(await pendingPassword(item.id)).toBeNull();
    expect(badge).toHaveBeenLastCalledWith({ text: "" });
  });
});
