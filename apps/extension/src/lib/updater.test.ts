import { beforeEach, describe, expect, it, vi } from "vitest";
import { memoryArea } from "./test-utils.ts";

let held = false;
vi.mock("./controller.ts", () => ({
  hasHeldPassword: () => held,
  setHeldChangeHook: () => {},
}));

import { addPending, removePending } from "./pending.ts";
import { setState } from "./state.ts";
import {
  onUpdateAvailable,
  popupClosed,
  popupOpened,
  reloadIfSafe,
  updatePending,
} from "./updater.ts";

const reload = vi.fn();
const requestUpdateCheck = vi.fn(async () => ({ status: "no_update" }));

const flush = () => new Promise((r) => setTimeout(r, 0));

beforeEach(async () => {
  held = false;
  reload.mockClear();
  requestUpdateCheck.mockClear();
  vi.stubGlobal("chrome", {
    storage: { session: memoryArea(), local: memoryArea() },
    runtime: { reload, requestUpdateCheck },
  });
  // Clear any pending flag left by an earlier test.
  await setState({ kind: "idle" });
  await reloadIfSafe();
  reload.mockClear();
});

const waiting = {
  kind: "waiting",
  q: "q",
  tabId: 1,
  origin: "https://a.example",
  number: 12,
  phoneId: "p",
  phoneName: "Phone",
  deadline: Date.now() + 60_000,
} as const;

describe("update reload decision", () => {
  it("reloads at once when idle", async () => {
    onUpdateAvailable();
    await flush();
    expect(reload).toHaveBeenCalledTimes(1);
    expect(updatePending()).toBe(false);
  });

  it("waits while a request is waiting on the phone, then reloads when it ends", async () => {
    await setState(waiting);
    onUpdateAvailable();
    await flush();
    expect(reload).not.toHaveBeenCalled();
    expect(updatePending()).toBe(true);
    await setState({ kind: "idle" });
    await reloadIfSafe();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("waits while a password is held", async () => {
    held = true;
    onUpdateAvailable();
    await flush();
    expect(reload).not.toHaveBeenCalled();
    held = false;
    await reloadIfSafe();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("never reloads while a password waits to be saved", async () => {
    const item = await addPending({
      tabId: 1,
      origin: "https://a.example",
      username: "",
      password: "p",
      source: "generated",
    });
    onUpdateAvailable();
    await flush();
    expect(reload).not.toHaveBeenCalled();
    expect(updatePending()).toBe(true);
    await removePending(item.id);
    await reloadIfSafe();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("waits while the popup is open and reloads when it closes", async () => {
    popupOpened();
    onUpdateAvailable();
    await flush();
    expect(reload).not.toHaveBeenCalled();
    popupClosed();
    await flush();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("does nothing when no update is pending", async () => {
    expect(await reloadIfSafe()).toBe(false);
    expect(reload).not.toHaveBeenCalled();
  });

  it("asks for an update check when the popup opens and ignores a throttled or failed check", async () => {
    requestUpdateCheck.mockRejectedValueOnce(new Error("throttled"));
    popupOpened();
    await flush();
    expect(requestUpdateCheck).toHaveBeenCalledTimes(1);
    popupClosed();
  });
});
