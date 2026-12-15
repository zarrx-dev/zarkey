import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  cancel,
  renamePhone,
  selectPhone,
  startFill,
  unpair,
  view,
} from "./controller.ts";
import {
  addPairing,
  cleanName,
  getBook,
  getState,
  MAX_NAME_LENGTH,
} from "./state.ts";
import { makePairing, memoryArea } from "./test-utils.ts";

class FakeSocket {
  static all: FakeSocket[] = [];
  closed = false;
  constructor(readonly url: string) {
    FakeSocket.all.push(this);
  }
  addEventListener(): void {}
  close(): void {
    this.closed = true;
  }
}

let local: ReturnType<typeof memoryArea>;
let fetchCalls: {
  url: string;
  method: string;
  body: Record<string, unknown>;
}[];

beforeEach(() => {
  local = memoryArea();
  fetchCalls = [];
  FakeSocket.all = [];
  vi.stubGlobal("chrome", {
    storage: { session: memoryArea(), local },
    tabs: {
      query: async () => [{ id: 1, url: "https://example.com/login" }],
    },
  });
  vi.stubGlobal("WebSocket", FakeSocket);
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: RequestInit) => {
      fetchCalls.push({
        url,
        method: init.method ?? "GET",
        body: JSON.parse(String(init.body)),
      });
      return { ok: true, status: 200 };
    }),
  );
});

afterEach(async () => {
  await cancel();
});

describe("migration of the single pairing of earlier versions", () => {
  it("keeps the pairing working as the only, current phone and removes the old key", async () => {
    const old = makePairing("Pixel of Alex");
    local.data.pairing = { relayUrl: old.relayUrl, record: old.record };

    const book = await getBook();
    expect(book.list).toHaveLength(1);
    expect(book.list[0]?.record).toEqual(old.record);
    expect(book.list[0]?.relayUrl).toBe(old.relayUrl);
    expect(book.list[0]?.id).toBe(old.record.rid);
    expect(book.list[0]?.name).toBe("Pixel of Alex");
    expect(book.list[0]?.customName).toBeUndefined();
    expect(book.current?.id).toBe(old.record.rid);
    expect("pairing" in local.data).toBe(false);
    expect(local.data.currentPhoneId).toBe(old.record.rid);

    const shown = await view();
    expect(shown.phones).toEqual([
      { id: old.record.rid, name: "Pixel of Alex" },
    ]);
    expect(shown.currentPhoneId).toBe(old.record.rid);

    // It still fills, with the old pairing's secrets.
    await startFill();
    expect(fetchCalls[0]?.body.rid).toBe(old.record.rid);
    expect((await getState()).kind).toBe("waiting");
  });

  it("does nothing when there is no old pairing, and is safe to run twice", async () => {
    expect((await getBook()).list).toEqual([]);
    const old = makePairing("Pixel");
    local.data.pairing = { relayUrl: old.relayUrl, record: old.record };
    await getBook();
    await getBook();
    expect((await getBook()).list).toHaveLength(1);
  });
});

describe("fill and the current phone", () => {
  it("asks only the current phone, and the waiting state names it", async () => {
    const a = makePairing("Pixel", 1);
    const b = makePairing("iQOO", 2);
    await addPairing(a);
    await addPairing(b);
    expect((await view()).currentPhoneId).toBe(b.id);

    await startFill();
    expect(fetchCalls).toHaveLength(1);
    expect(fetchCalls[0]?.body.rid).toBe(b.id);
    const state = await getState();
    expect(state).toMatchObject({
      kind: "waiting",
      phoneId: b.id,
      phoneName: "iQOO",
    });
    await cancel();
    await vi.waitFor(() => expect(fetchCalls).toHaveLength(2));
    expect(fetchCalls[1]).toMatchObject({
      method: "DELETE",
      url: "http://localhost:8787/v1/requests",
    });

    await selectPhone(a.id);
    await startFill();
    expect(fetchCalls[2]?.body.rid).toBe(a.id);
  });

  it("asks nobody with no phones paired", async () => {
    await startFill();
    expect(fetchCalls).toHaveLength(0);
    expect(await getState()).toMatchObject({ kind: "error" });
  });
});

describe("switching the current phone", () => {
  it("changes the current phone and ignores an unknown one", async () => {
    const a = makePairing("Pixel", 1);
    const b = makePairing("iQOO", 2);
    await addPairing(a);
    await addPairing(b);
    await selectPhone(a.id);
    expect((await view()).currentPhoneId).toBe(a.id);
    await selectPhone("nope");
    expect((await view()).currentPhoneId).toBe(a.id);
  });

  it("makes a newly paired phone current", async () => {
    const a = makePairing("Pixel", 1);
    await addPairing(a);
    const b = makePairing("iQOO", 2);
    await addPairing(b);
    expect((await view()).currentPhoneId).toBe(b.id);
    expect((await view()).phones.map((p) => p.name)).toEqual(["Pixel", "iQOO"]);
  });
});

describe("unpairing", () => {
  it("removes one of two, tells the relay for that pairing only, and keeps the other", async () => {
    const a = makePairing("Pixel", 1);
    const b = makePairing("iQOO", 2);
    await addPairing(a);
    await addPairing(b);
    await unpair(a.id);
    await vi.waitFor(() => expect(fetchCalls).toHaveLength(1));
    expect(fetchCalls[0]).toMatchObject({
      url: "http://localhost:8787/v1/pairings",
      method: "DELETE",
      body: { rid: a.id, token: a.record.t },
    });
    const shown = await view();
    expect(shown.phones.map((p) => p.id)).toEqual([b.id]);
    expect(shown.currentPhoneId).toBe(b.id);
  });

  it("picks another phone as current when the current one goes", async () => {
    const a = makePairing("A", 1);
    const b = makePairing("B", 2);
    const c = makePairing("C", 3);
    for (const p of [a, b, c]) {
      await addPairing(p);
    }
    await selectPhone(b.id);
    await unpair(a.id);
    expect((await view()).currentPhoneId).toBe(b.id);
    await unpair(b.id);
    expect((await view()).currentPhoneId).toBe(c.id);
    expect((await getBook()).current?.id).toBe(c.id);
  });

  it("gives not paired after the last phone", async () => {
    const a = makePairing("A", 1);
    await addPairing(a);
    await unpair(a.id);
    const shown = await view();
    expect(shown.phones).toEqual([]);
    expect(shown.currentPhoneId).toBeNull();
    expect(shown.state.kind).toBe("idle");
    expect(Object.keys(local.data)).toEqual([]);
  });

  it("keeps working if the relay cannot be reached", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("offline");
      }),
    );
    const a = makePairing("A", 1);
    await addPairing(a);
    await unpair(a.id);
    expect((await view()).phones).toEqual([]);
  });
});

describe("renaming", () => {
  it("checks the name: trimmed, not empty, at most 40 characters", () => {
    expect(cleanName("  Work phone  ")).toBe("Work phone");
    expect(cleanName("")).toBeNull();
    expect(cleanName("   ")).toBeNull();
    expect(cleanName("x".repeat(MAX_NAME_LENGTH))).toBe("x".repeat(40));
    expect(cleanName("x".repeat(MAX_NAME_LENGTH + 1))).toBeNull();
    expect(cleanName(` ${"x".repeat(40)} `)).toBe("x".repeat(40));
  });

  it("stores a trimmed custom name locally and shows it", async () => {
    const a = makePairing("Pixel of Alex");
    await addPairing(a);
    expect(await renamePhone(a.id, "  Work phone ")).toBe(true);
    const book = await getBook();
    expect(book.list[0]?.customName).toBe("Work phone");
    expect(book.list[0]?.name).toBe("Pixel of Alex");
    expect((await view()).phones[0]?.name).toBe("Work phone");
    expect(fetchCalls).toHaveLength(0);
  });

  it("refuses an empty or too long name and leaves the name alone", async () => {
    const a = makePairing("Pixel");
    await addPairing(a);
    expect(await renamePhone(a.id, "   ")).toBe(false);
    expect(await renamePhone(a.id, "x".repeat(41))).toBe(false);
    expect((await view()).phones[0]?.name).toBe("Pixel");
    expect(await renamePhone(a.id, "x".repeat(40))).toBe(true);
  });

  it("drops the custom name when set back to the paired name", async () => {
    const a = makePairing("Pixel");
    await addPairing(a);
    await renamePhone(a.id, "Work");
    await renamePhone(a.id, "Pixel");
    expect((await getBook()).list[0]?.customName).toBeUndefined();
  });
});

describe("a request in flight", () => {
  it("survives a rename and a change of the current phone", async () => {
    const a = makePairing("Pixel", 1);
    const b = makePairing("iQOO", 2);
    await addPairing(a);
    await addPairing(b);
    await startFill();
    const socket = FakeSocket.all.at(-1);

    await renamePhone(b.id, "Work phone");
    await selectPhone(a.id);

    expect(socket?.closed).toBe(false);
    const shown = await view();
    expect(shown.state).toMatchObject({
      kind: "waiting",
      phoneId: b.id,
      phoneName: "Work phone",
    });
    expect(shown.currentPhoneId).toBe(a.id);
  });

  it("is cancelled when its phone is unpaired, but not when another is", async () => {
    const a = makePairing("Pixel", 1);
    const b = makePairing("iQOO", 2);
    await addPairing(a);
    await addPairing(b);
    await startFill();
    const socket = FakeSocket.all.at(-1);

    await unpair(a.id);
    expect(socket?.closed).toBe(false);
    expect((await getState()).kind).toBe("waiting");

    await unpair(b.id);
    expect(socket?.closed).toBe(true);
    expect(await getState()).toEqual({ kind: "idle" });
  });
});
