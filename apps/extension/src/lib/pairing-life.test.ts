import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cancel, startFill } from "./controller.ts";
import {
  checkPairings,
  handleAlarm,
  pairingCompleted,
  refreshPairing,
} from "./pairing-life.ts";
import { addPairing, getBook, getState } from "./state.ts";
import { fakeAlarms, makePairing, memoryArea } from "./test-utils.ts";

class FakeSocket {
  constructor(readonly url: string) {}
  addEventListener(): void {}
  close(): void {}
}

let alarms: ReturnType<typeof fakeAlarms>;
let fetchMock: ReturnType<typeof vi.fn>;

function relayAnswers(status: number, body: unknown) {
  fetchMock = vi.fn(async () => new Response(JSON.stringify(body), { status }));
  vi.stubGlobal("fetch", fetchMock);
}

beforeEach(() => {
  alarms = fakeAlarms();
  vi.stubGlobal("chrome", {
    storage: { session: memoryArea(), local: memoryArea() },
    tabs: {
      query: async () => [{ id: 1, url: "https://example.com/login" }],
    },
    alarms,
  });
  vi.stubGlobal("WebSocket", FakeSocket);
  relayAnswers(200, { expiresAt: null });
});

afterEach(async () => {
  await cancel();
});

describe("end time of a pairing", () => {
  it("is fetched after pairing and sets an alarm at the returned time", async () => {
    const pairing = makePairing("Pixel");
    await addPairing(pairing);
    const at = Date.now() + 3_600_000;
    relayAnswers(200, { expiresAt: at });
    await pairingCompleted(pairing.id);
    const [url] = fetchMock.mock.calls[0] as unknown as [string];
    expect(url).toBe(
      `http://localhost:8787/v1/pairings/status?rid=${encodeURIComponent(pairing.record.rid)}&token=${encodeURIComponent(pairing.record.t)}`,
    );
    expect(alarms.alarms.get(`pairing-end:${pairing.id}`)).toEqual({
      when: at,
    });
    expect((await getBook()).list[0]?.expiresAt).toBe(at);
    expect(alarms.alarms.has(`pairing-refresh:${pairing.id}:1`)).toBe(true);
    expect(alarms.alarms.has(`pairing-refresh:${pairing.id}:5`)).toBe(true);
  });

  it("clears the alarm when the phone makes it never end", async () => {
    const pairing = makePairing("Pixel");
    await addPairing(pairing);
    relayAnswers(200, { expiresAt: Date.now() + 60_000 });
    await refreshPairing(pairing.id);
    expect(alarms.alarms.has(`pairing-end:${pairing.id}`)).toBe(true);
    relayAnswers(200, { expiresAt: null });
    await refreshPairing(pairing.id);
    expect(alarms.alarms.has(`pairing-end:${pairing.id}`)).toBe(false);
    expect((await getBook()).list[0]?.expiresAt).toBeNull();
  });

  it("removes the pairing when its alarm fires, without asking the relay", async () => {
    const pairing = makePairing("Pixel");
    await addPairing(pairing);
    await handleAlarm(`pairing-end:${pairing.id}`);
    expect((await getBook()).list).toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("removes a pairing already past its end time at startup, and schedules a future one", async () => {
    const past = makePairing("Old", 1);
    const future = makePairing("New", 2);
    await addPairing({ ...past, expiresAt: Date.now() - 1000 });
    const at = Date.now() + 3_600_000;
    await addPairing({ ...future, expiresAt: at });
    fetchMock = vi.fn(async () => {
      throw new Error("offline");
    });
    vi.stubGlobal("fetch", fetchMock);
    await checkPairings();
    expect((await getBook()).list.map((p) => p.id)).toEqual([future.id]);
    expect(alarms.alarms.get(`pairing-end:${future.id}`)).toEqual({ when: at });
    expect(alarms.alarms.has(`pairing-end:${past.id}`)).toBe(false);
  });

  it("keeps the pairing on a network error", async () => {
    const pairing = makePairing("Pixel");
    await addPairing(pairing);
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("offline");
      }),
    );
    await refreshPairing(pairing.id);
    expect((await getBook()).list).toHaveLength(1);
  });

  it("forgets the pairing when the status answers 410", async () => {
    const pairing = makePairing("Pixel");
    await addPairing(pairing);
    relayAnswers(410, { error: "pairing_ended" });
    await refreshPairing(pairing.id);
    expect((await getBook()).list).toEqual([]);
  });

  it("forgets the pairing when a normal refresh answers 401", async () => {
    const pairing = makePairing("Pixel");
    await addPairing(pairing);
    relayAnswers(401, { error: "bad_token" });
    await refreshPairing(pairing.id);
    expect((await getBook()).list).toEqual([]);
  });

  it("keeps a just-paired pairing when the phone has not registered yet (401)", async () => {
    const pairing = makePairing("Pixel");
    await addPairing(pairing);
    relayAnswers(401, { error: "bad_token" });
    await pairingCompleted(pairing.id);
    expect((await getBook()).list).toHaveLength(1);
  });

  it("keeps the pairing when a refresh alarm gets 401, then learns the end time", async () => {
    const pairing = makePairing("Pixel");
    await addPairing(pairing);
    relayAnswers(401, { error: "bad_token" });
    await handleAlarm(`pairing-refresh:${pairing.id}:1`);
    expect((await getBook()).list).toHaveLength(1);
    const at = Date.now() + 3_600_000;
    relayAnswers(200, { expiresAt: at });
    await handleAlarm(`pairing-refresh:${pairing.id}:5`);
    expect((await getBook()).list[0]?.expiresAt).toBe(at);
  });

  it("forgets a just-paired pairing on 410", async () => {
    const pairing = makePairing("Pixel");
    await addPairing(pairing);
    relayAnswers(410, { error: "pairing_ended" });
    await pairingCompleted(pairing.id);
    expect((await getBook()).list).toEqual([]);
  });
});

describe("a fill request for a pairing the relay dropped", () => {
  it("removes the pairing on 410 and says it ended", async () => {
    const pairing = makePairing("Pixel");
    await addPairing(pairing);
    relayAnswers(410, { error: "pairing_ended" });
    await startFill();
    expect((await getBook()).list).toEqual([]);
    expect(await getState()).toMatchObject({
      kind: "error",
      message: "This pairing has ended. Pair again.",
    });
  });

  it("removes the pairing on 401 and keeps the removed message", async () => {
    const pairing = makePairing("Pixel");
    await addPairing(pairing);
    relayAnswers(401, { error: "bad_token" });
    await startFill();
    expect((await getBook()).list).toEqual([]);
    expect(await getState()).toMatchObject({
      kind: "error",
      message: "This pairing was removed. Pair again.",
    });
  });
});
