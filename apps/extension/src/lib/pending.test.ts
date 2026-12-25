import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  addPending,
  getPending,
  listPending,
  refreshBadge,
  removePending,
  setPendingUsername,
} from "./pending.ts";
import { memoryArea } from "./test-utils.ts";

const login = {
  tabId: 1,
  origin: "https://a.example",
  username: "",
  password: "p",
  source: "generated",
} as const;

const badge = vi.fn(async (_details: { text: string }) => {});
let session: ReturnType<typeof memoryArea>;
let local: ReturnType<typeof memoryArea>;

beforeEach(() => {
  badge.mockClear();
  session = memoryArea();
  local = memoryArea();
  vi.stubGlobal("chrome", {
    storage: { session, local },
    action: {
      setBadgeText: badge,
      setBadgeBackgroundColor: async () => {},
    },
  });
});

describe("pending logins", () => {
  it("keeps every one of several writes made at once", async () => {
    await Promise.all([
      addPending({ ...login, password: "1" }),
      addPending({ ...login, password: "2" }),
      addPending({ ...login, password: "3" }),
    ]);
    const list = await listPending();
    expect(list.map((p) => p.password)).toEqual(["1", "2", "3"]);
    expect(new Set(list.map((p) => p.id)).size).toBe(3);
  });

  it("is only ever in session storage", async () => {
    await addPending(login);
    expect(Object.keys(local.data)).toEqual([]);
    expect(Object.keys(session.data)).toEqual(["pendingLogins"]);
  });

  it("changes and removes one by its id", async () => {
    const first = await addPending(login);
    const second = await addPending(login);
    await setPendingUsername(first.id, "x".repeat(300));
    expect((await getPending(first.id))?.username).toHaveLength(256);
    await removePending(first.id);
    expect((await listPending()).map((p) => p.id)).toEqual([second.id]);
    await removePending(second.id);
    expect(session.data).toEqual({});
  });

  it("shows the count on the badge, also after a restart", async () => {
    await addPending(login);
    await addPending(login);
    expect(badge).toHaveBeenLastCalledWith({ text: "2" });
    badge.mockClear();
    await refreshBadge();
    expect(badge).toHaveBeenLastCalledWith({ text: "2" });
  });
});
