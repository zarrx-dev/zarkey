import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_RELAY_URL } from "./config.ts";
import { cancel, startPairing, view } from "./controller.ts";
import { setRelayUrl } from "./relay-setting.ts";
import { addPairing, getState } from "./state.ts";
import { makePairing, memoryArea } from "./test-utils.ts";

class FakeSocket {
  constructor(readonly url: string) {}
  addEventListener(): void {}
  close(): void {}
}

let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  fetchMock = vi.fn(async () => new Response("{}", { status: 201 }));
  vi.stubGlobal("fetch", fetchMock);
  vi.stubGlobal("WebSocket", FakeSocket);
  vi.stubGlobal("chrome", {
    storage: { session: memoryArea(), local: memoryArea() },
    tabs: { query: async () => [{ id: 1, url: "https://example.com/" }] },
  });
});

afterEach(async () => {
  await cancel();
});

describe("pairing and the relay setting", () => {
  it("uses the default relay when none is chosen", async () => {
    await startPairing();
    const [url] = fetchMock.mock.calls[0] as unknown as [string];
    expect(url).toBe(`${DEFAULT_RELAY_URL}/v1/pair/hello`);
    expect((await getState()).kind).toBe("pairing");
  });

  it("uses the chosen relay for a new pairing", async () => {
    await setRelayUrl("https://relay.example.com:8443");
    await startPairing();
    const [url] = fetchMock.mock.calls[0] as unknown as [string];
    expect(url).toBe("https://relay.example.com:8443/v1/pair/hello");
    const { qr } = await view();
    expect(decodeURIComponent(qr ?? "")).toContain(
      "r=https://relay.example.com:8443&",
    );
  });

  it("keeps the relay of an existing pairing when another is chosen", async () => {
    const pairing = makePairing("Pixel");
    await addPairing(pairing);
    await setRelayUrl("https://relay.example.com");
    const shown = await view();
    expect(shown.relayUrl).toBe("https://relay.example.com");
    expect(shown.pairedRelayUrl).toBe(pairing.relayUrl);
  });
});
