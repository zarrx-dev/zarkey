import {
  RELAY_MIN_PROTOCOL,
  RELAY_PROTOCOL,
  relayCompatibility,
} from "@zarkey/protocol";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_RELAY_URL } from "./config.ts";
import {
  checkRelay,
  getRelayUrl,
  RELAY_MESSAGES,
  relayHost,
  resetRelayUrl,
  saveRelay,
  setRelayUrl,
} from "./relay-setting.ts";
import { memoryArea } from "./test-utils.ts";

// The relay-too-old outcome cannot happen while this build speaks protocol 1,
// so the helper is wrapped to let one test force it.
vi.mock("@zarkey/protocol", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@zarkey/protocol")>();
  return { ...actual, relayCompatibility: vi.fn(actual.relayCompatibility) };
});

const info = {
  service: "zarkey-relay",
  protocol: RELAY_PROTOCOL,
  minProtocol: RELAY_MIN_PROTOCOL,
  version: "0.1.0",
};

function answering(body: unknown, status = 200): typeof fetch {
  return vi.fn(
    async () =>
      new Response(typeof body === "string" ? body : JSON.stringify(body), {
        status,
      }),
  ) as unknown as typeof fetch;
}

beforeEach(() => {
  vi.stubGlobal("chrome", { storage: { local: memoryArea() } });
});

afterEach(() => {
  vi.useRealTimers();
});

describe("the chosen relay", () => {
  it("is the default until one is saved", async () => {
    expect(await getRelayUrl()).toBe(DEFAULT_RELAY_URL);
  });

  it("is the saved one, and reset removes it", async () => {
    await setRelayUrl("https://relay.example.com:8443");
    expect(await getRelayUrl()).toBe("https://relay.example.com:8443");
    await resetRelayUrl();
    expect(await getRelayUrl()).toBe(DEFAULT_RELAY_URL);
    const stored = await chrome.storage.local.get("relayUrl");
    expect("relayUrl" in stored).toBe(false);
  });
});

describe("relayHost", () => {
  it("shows the host and the port when there is one", () => {
    expect(relayHost("https://zarkey-relay.zarrx.com")).toBe(
      "zarkey-relay.zarrx.com",
    );
    expect(relayHost("https://relay.example.com:8443/x")).toBe(
      "relay.example.com:8443",
    );
    expect(relayHost("not a url")).toBe("not a url");
  });
});

describe("checkRelay", () => {
  it("accepts a Zarkey relay, asking its info address", async () => {
    const fetchImpl = answering(info);
    const result = await checkRelay(" https://relay.example.com:8443/ ", {
      fetchImpl,
    });
    expect(result).toEqual({ ok: true, url: "https://relay.example.com:8443" });
    expect(vi.mocked(fetchImpl).mock.calls[0]?.[0]).toBe(
      "https://relay.example.com:8443/v1/info",
    );
  });

  it("refuses an address before any request", async () => {
    const fetchImpl = answering(info);
    const check = async (url: string) =>
      (await checkRelay(url, { fetchImpl })) as { message: string };
    expect((await check("http://relay.example.com")).message).toBe(
      RELAY_MESSAGES.scheme,
    );
    expect((await check("relay.example.com")).message).toBe(
      RELAY_MESSAGES.scheme,
    );
    expect((await check("https://relay.example.com:0")).message).toBe(
      RELAY_MESSAGES.port,
    );
    expect((await check("https://relay.example.com:65536")).message).toBe(
      RELAY_MESSAGES.port,
    );
    expect((await check("https://")).message).toBe(RELAY_MESSAGES.invalid);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("allows plain http for localhost", async () => {
    const result = await checkRelay("http://localhost:8787", {
      fetchImpl: answering(info),
    });
    expect(result).toEqual({ ok: true, url: "http://localhost:8787" });
  });

  it("says it cannot reach a relay that fails, errors or answers not ok", async () => {
    const failing = vi.fn(async () => {
      throw new TypeError("network");
    }) as unknown as typeof fetch;
    for (const fetchImpl of [
      failing,
      answering(info, 500),
      answering({}, 404),
    ]) {
      expect(
        await checkRelay("https://relay.example.com", { fetchImpl }),
      ).toEqual({ ok: false, message: RELAY_MESSAGES.unreachable });
    }
  });

  it("says it cannot reach a relay that does not answer in time", async () => {
    vi.useFakeTimers();
    const hanging = vi.fn(
      (_url: string, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () =>
            reject(new DOMException("aborted", "AbortError")),
          );
        }),
    ) as unknown as typeof fetch;
    const pending = checkRelay("https://relay.example.com", {
      fetchImpl: hanging,
      timeoutMs: 5_000,
    });
    await vi.advanceTimersByTimeAsync(5_000);
    expect(await pending).toEqual({
      ok: false,
      message: RELAY_MESSAGES.unreachable,
    });
  });

  it("says it is not a Zarkey relay for other answers", async () => {
    for (const body of [
      "<html>hello</html>",
      "null",
      { ok: true },
      { ...info, service: "other" },
      { ...info, protocol: "1" },
      { service: info.service, protocol: 1 },
    ]) {
      expect(
        await checkRelay("https://relay.example.com", {
          fetchImpl: answering(body),
        }),
      ).toEqual({ ok: false, message: RELAY_MESSAGES.notRelay });
    }
  });

  it("accepts a relay that adds fields to its answer", async () => {
    expect(
      await checkRelay("https://relay.example.com", {
        fetchImpl: answering({ ...info, region: "eu" }),
      }),
    ).toEqual({ ok: true, url: "https://relay.example.com" });
  });

  it("accepts a newer relay that still supports this protocol", async () => {
    expect(
      await checkRelay("https://relay.example.com", {
        fetchImpl: answering({
          ...info,
          protocol: RELAY_PROTOCOL + 2,
          minProtocol: RELAY_PROTOCOL,
        }),
      }),
    ).toEqual({ ok: true, url: "https://relay.example.com" });
  });

  it("asks to update Zarkey when the relay's oldest protocol is newer", async () => {
    for (const minProtocol of [RELAY_PROTOCOL + 1, RELAY_PROTOCOL + 5]) {
      expect(
        await checkRelay("https://relay.example.com", {
          fetchImpl: answering({
            ...info,
            protocol: minProtocol + 1,
            minProtocol,
          }),
        }),
      ).toEqual({ ok: false, message: "Update Zarkey" });
    }
  });

  it("says the relay needs an update when it is behind this build", async () => {
    vi.mocked(relayCompatibility).mockReturnValueOnce("relay-too-old");
    expect(
      await checkRelay("https://relay.example.com", {
        fetchImpl: answering(info),
      }),
    ).toEqual({ ok: false, message: "Relay needs an update" });
  });
});

describe("saveRelay", () => {
  it("saves only after the check passes", async () => {
    const bad = await saveRelay("https://relay.example.com", {
      fetchImpl: answering({ ...info, service: "other" }),
    });
    expect(bad.ok).toBe(false);
    expect(await getRelayUrl()).toBe(DEFAULT_RELAY_URL);

    const good = await saveRelay("https://relay.example.com/", {
      fetchImpl: answering(info),
    });
    expect(good).toEqual({ ok: true, url: "https://relay.example.com" });
    expect(await getRelayUrl()).toBe("https://relay.example.com");
  });
});
