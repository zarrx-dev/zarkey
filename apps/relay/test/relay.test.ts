import { mkdtempSync, rmSync } from "node:fs";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import {
  createPairingOffer,
  type Envelope,
  extensionOpenAnswer,
  extensionOpenProgress,
  newRequest,
  phoneAcceptPairing,
  phoneOpenOffer,
  phoneOpenRequest,
  RELAY_MIN_PROTOCOL,
  RELAY_PROTOCOL,
  RelayInfo,
  sealAnswer,
  sealProgress,
} from "@zarkey/protocol";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import pkg from "../package.json" with { type: "json" };
import { SqliteStore } from "../src/node/sqlite-store.ts";
import {
  call,
  type Harness,
  openWait,
  type PairedPair,
  pairOverRelay,
  startHarness,
} from "./harness.ts";

let h: Harness;

beforeEach(async () => {
  h = await startHarness();
});

afterEach(async () => {
  await h.stop();
});

function query(pair: PairedPair): string {
  return `rid=${pair.phone.rid}&token=${pair.phone.t}`;
}

describe("health and cors", () => {
  it("answers /health", async () => {
    expect(await call(h, "GET", "/health")).toEqual({
      status: 200,
      json: { ok: true },
    });
  });

  it("answers /v1/info with the service, protocol and version", async () => {
    const { status, json } = await call(h, "GET", "/v1/info");
    expect(status).toBe(200);
    const info = RelayInfo.parse(json);
    expect(info.protocol).toBe(RELAY_PROTOCOL);
    expect(info.minProtocol).toBe(RELAY_MIN_PROTOCOL);
    expect(info.version).toBe(pkg.version);
  });

  it("allows any origin with the listed methods", async () => {
    const response = await fetch(`${h.base}/v1/requests`, {
      method: "OPTIONS",
      headers: {
        origin: "chrome-extension://abc",
        "access-control-request-method": "POST",
        "access-control-request-headers": "content-type",
      },
    });
    expect(response.headers.get("access-control-allow-origin")).toBe("*");
    expect(response.headers.get("access-control-allow-methods")).toContain(
      "DELETE",
    );
    expect(response.headers.get("access-control-allow-headers")).toContain(
      "content-type",
    );
  });
});

describe("full flow", () => {
  it("pairs, requests, answers and opens the credentials", async () => {
    const pair = await pairOverRelay(h);
    expect(pair.ext.rid).toBe(pair.phone.rid);
    expect(pair.ext.pairKey).toBe(pair.phone.pairKey);

    const { q, body } = newRequest(pair.ext, { origin: "https://example.com" });
    const posted = await call(h, "POST", "/v1/requests", body);
    expect(posted.status).toBe(202);
    expect(h.push.sent).toEqual([
      {
        to: pair.pushToken,
        title: "Browser request",
        body: "Open Zarkey to review it",
        data: { q, rid: pair.ext.rid },
        priority: "high",
        channelId: "sign-in-requests",
        categoryId: "signinrequest",
      },
    ]);

    const wait = openWait(h, `/v1/requests/${q}/wait?${query(pair)}`);

    const fetched = await call(h, "GET", `/v1/requests/${q}?${query(pair)}`);
    expect(fetched.status).toBe(200);
    const opened = phoneOpenRequest(
      pair.phone,
      q,
      fetched.json.env as Envelope,
    );
    expect(opened.origin).toBe("https://example.com");

    const answer = sealAnswer(pair.phone, q, {
      status: "approved",
      username: "shahzar",
      password: "correct horse",
    });
    expect((await call(h, "POST", "/v1/answers", answer)).status).toBe(201);

    const message = await wait.first;
    expect(message.type).toBe("answer");
    await wait.closed;
    expect(extensionOpenAnswer(pair.ext, q, message.env as Envelope)).toEqual({
      status: "approved",
      username: "shahzar",
      password: "correct horse",
    });

    // Delivered and deleted: nothing left to fetch or answer twice.
    expect(
      (await call(h, "GET", `/v1/requests/${q}?${query(pair)}`)).status,
    ).toBe(404);
  });

  it("delivers an answer that arrived before the extension reconnected", async () => {
    const pair = await pairOverRelay(h);
    const { q, body } = newRequest(pair.ext, { origin: "https://example.com" });
    await call(h, "POST", "/v1/requests", body);
    await call(
      h,
      "POST",
      "/v1/answers",
      sealAnswer(pair.phone, q, { status: "denied" }),
    );
    // The answered request can no longer be fetched by the phone.
    expect(
      (await call(h, "GET", `/v1/requests/${q}?${query(pair)}`)).status,
    ).toBe(404);

    const wait = openWait(h, `/v1/requests/${q}/wait?${query(pair)}`);
    const message = await wait.first;
    await wait.closed;
    expect(extensionOpenAnswer(pair.ext, q, message.env as Envelope)).toEqual({
      status: "denied",
    });
  });

  it("answers only once", async () => {
    const pair = await pairOverRelay(h);
    const { q, body } = newRequest(pair.ext, { origin: "https://example.com" });
    await call(h, "POST", "/v1/requests", body);
    const answer = sealAnswer(pair.phone, q, { status: "denied" });
    expect((await call(h, "POST", "/v1/answers", answer)).status).toBe(201);
    expect((await call(h, "POST", "/v1/answers", answer)).status).toBe(409);
  });

  it("closes a request wait with a timeout when the request expires", async () => {
    const pair = await pairOverRelay(h);
    const { q, body } = newRequest(pair.ext, { origin: "https://example.com" });
    await call(h, "POST", "/v1/requests", body);
    h.clock.t += 61_000;
    const wait = openWait(h, `/v1/requests/${q}/wait?${query(pair)}`);
    expect((await wait.first).type).toBe("timeout");
    await wait.closed;
  });

  it("refuses a wait with a wrong token", async () => {
    const pair = await pairOverRelay(h);
    const { q, body } = newRequest(pair.ext, { origin: "https://example.com" });
    await call(h, "POST", "/v1/requests", body);
    const wait = openWait(
      h,
      `/v1/requests/${q}/wait?rid=${pair.phone.rid}&token=${"A".repeat(43)}`,
    );
    expect(await wait.first).toEqual({ type: "error", error: "bad_token" });
    await wait.closed;
  });
});

/** Sends a raw WebSocket upgrade request and returns the first response line. */
function rawUpgrade(h: Harness, path: string): Promise<string> {
  return new Promise((resolve) => {
    const socket = connect(Number(new URL(h.base).port), "127.0.0.1");
    let data = "";
    socket.on("data", (chunk) => {
      data += chunk.toString();
    });
    socket.on("error", () => {});
    socket.on("close", () => resolve(data.split("\r\n")[0] ?? ""));
    socket.write(
      `GET ${path} HTTP/1.1\r\nHost: relay.local\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n\r\n`,
    );
  });
}

describe("malformed upgrade paths", () => {
  it("answers 400 and stays up for a bad escape in the id", async () => {
    expect(await rawUpgrade(h, "/v1/pair/%E0/wait")).toBe(
      "HTTP/1.1 400 Bad Request",
    );
    expect(await rawUpgrade(h, "/v1/requests/%E0/wait?rid=a&token=b")).toBe(
      "HTTP/1.1 400 Bad Request",
    );
    expect(await rawUpgrade(h, "http://")).toBe("HTTP/1.1 400 Bad Request");
    expect((await call(h, "GET", "/health")).status).toBe(200);
  });

  it("does not crash on bad escapes over plain HTTP", async () => {
    const response = await fetch(`${h.base}/v1/pair/%E0/hello`);
    expect(response.status).toBeLessThan(500);
    expect((await call(h, "GET", "/health")).status).toBe(200);
  });
});

describe("pairing channel", () => {
  it("refuses a second hello for the same channel", async () => {
    const offer = createPairingOffer({
      relayUrl: h.base,
      browserName: "Brave",
    });
    const body = { c: offer.state.c, env: offer.hello };
    expect((await call(h, "POST", "/v1/pair/hello", body)).status).toBe(201);
    const second = await call(h, "POST", "/v1/pair/hello", body);
    expect(second).toEqual({ status: 409, json: { error: "exists" } });
  });

  it("returns 404 for a missing channel and after it expires", async () => {
    const offer = createPairingOffer({
      relayUrl: h.base,
      browserName: "Brave",
    });
    const missing = await call(h, "GET", `/v1/pair/${offer.state.c}/hello`);
    expect(missing.status).toBe(404);
    await call(h, "POST", "/v1/pair/hello", {
      c: offer.state.c,
      env: offer.hello,
    });
    h.clock.t += 5 * 60_000 + 1;
    const expired = await call(h, "GET", `/v1/pair/${offer.state.c}/hello`);
    expect(expired).toEqual({ status: 404, json: { error: "expired" } });
  });

  it("accepts only one phone message", async () => {
    const offer = createPairingOffer({
      relayUrl: h.base,
      browserName: "Brave",
    });
    await call(h, "POST", "/v1/pair/hello", {
      c: offer.state.c,
      env: offer.hello,
    });
    const accepted = phoneAcceptPairing(
      phoneOpenOffer(offer.qr, offer.hello),
      "Pixel",
      "ExponentPushToken[x]",
      null,
    );
    const body = { c: offer.state.c, env: accepted.phoneMessage };
    expect((await call(h, "POST", "/v1/pair/phone", body)).status).toBe(201);
    expect((await call(h, "POST", "/v1/pair/phone", body)).status).toBe(409);

    // A wait that opens later still gets the stored message, then the channel is deleted.
    const wait = openWait(h, `/v1/pair/${offer.state.c}/wait`);
    expect((await wait.first).type).toBe("phone");
    await wait.closed;
    expect(
      (await call(h, "GET", `/v1/pair/${offer.state.c}/hello`)).status,
    ).toBe(404);
  });

  it("closes the wait when the channel has expired", async () => {
    const offer = createPairingOffer({
      relayUrl: h.base,
      browserName: "Brave",
    });
    await call(h, "POST", "/v1/pair/hello", {
      c: offer.state.c,
      env: offer.hello,
    });
    h.clock.t += 5 * 60_000 + 1;
    const wait = openWait(h, `/v1/pair/${offer.state.c}/wait`);
    expect((await wait.first).type).toBeDefined();
    await wait.closed;
  });
});

describe("self-presenting pairings", () => {
  it("sends a data-only push to a pairing registered with selfPresent", async () => {
    const pair = await pairOverRelay(h, undefined, true);
    const { q, body } = newRequest(pair.ext, { origin: "https://example.com" });
    expect((await call(h, "POST", "/v1/requests", body)).status).toBe(202);
    await expect.poll(() => h.push.sent.length).toBe(1);
    expect(h.push.sent[0]).toEqual({
      to: pair.pushToken,
      data: { kind: "signin", q, rid: pair.ext.rid },
      priority: "high",
      _contentAvailable: true,
    });
  });

  it("switches an existing pairing to data-only when its update carries the flag, and ignores a bad flag", async () => {
    const pair = await pairOverRelay(h);
    const update = (extra: Record<string, unknown>) =>
      call(h, "POST", "/v1/pairings/push", {
        rid: pair.phone.rid,
        token: pair.phone.t,
        pushToken: pair.pushToken,
        ...extra,
      });

    expect((await update({ selfPresent: "yes" })).status).toBe(200);
    const first = newRequest(pair.ext, { origin: "https://example.com" });
    await call(h, "POST", "/v1/requests", first.body);
    await expect.poll(() => h.push.sent.length).toBe(1);
    expect(h.push.sent[0]).toHaveProperty("title", "Browser request");

    expect((await update({ selfPresent: true })).status).toBe(200);
    const second = newRequest(pair.ext, { origin: "https://example.com" });
    await call(h, "POST", "/v1/requests", second.body);
    await expect.poll(() => h.push.sent.length).toBe(2);
    expect(h.push.sent[1]).not.toHaveProperty("title");
    expect(h.push.sent[1]).toHaveProperty("_contentAvailable", true);

    // An update without the flag leaves it as it was.
    expect((await update({})).status).toBe(200);
    const third = newRequest(pair.ext, { origin: "https://example.com" });
    await call(h, "POST", "/v1/requests", third.body);
    await expect.poll(() => h.push.sent.length).toBe(3);
    expect(h.push.sent[2]).toHaveProperty("_contentAvailable", true);
  });

  it("adds the column to a database from before the flag and keeps its pairings", async () => {
    const dir = mkdtempSync(join(tmpdir(), "zarkey-migrate-"));
    const path = join(dir, "old.db");
    try {
      const old = new DatabaseSync(path);
      old.exec(
        `CREATE TABLE pairings (rid TEXT PRIMARY KEY, push_token TEXT NOT NULL, token_hash TEXT NOT NULL, created INTEGER NOT NULL, last_used INTEGER NOT NULL);
         INSERT INTO pairings VALUES ('r1', 'tok', 'hash', 1, 2);`,
      );
      old.close();
      for (let i = 0; i < 2; i++) {
        const store = new SqliteStore(path);
        const row = await store.getPairing("r1");
        expect(row?.pushToken).toBe(i === 0 ? "tok" : "tok2");
        expect(row?.selfPresent).toBe(i === 1);
        await store.updatePushToken("r1", "tok2", true);
        expect((await store.getPairing("r1"))?.selfPresent).toBe(true);
        store.close();
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("done pushes", () => {
  const sentKinds = () =>
    h.push.sent.map((m) => (m.data as { kind?: string }).kind ?? "display");

  async function post(pair: PairedPair) {
    const { q, body } = newRequest(pair.ext, { origin: "https://example.com" });
    expect((await call(h, "POST", "/v1/requests", body)).status).toBe(202);
    await expect.poll(() => h.push.sent.length).toBe(1);
    return q;
  }

  it("sends one done push when the request is approved", async () => {
    const pair = await pairOverRelay(h, undefined, true);
    const q = await post(pair);
    const answer = sealAnswer(pair.phone, q, {
      status: "approved",
      username: "u",
      password: "p",
    });
    expect((await call(h, "POST", "/v1/answers", answer)).status).toBe(201);
    expect(h.push.sent).toHaveLength(2);
    expect(h.push.sent[1]).toEqual({
      to: pair.pushToken,
      data: { kind: "signin-done", q },
      priority: "high",
      _contentAvailable: true,
    });
    // A second answer is refused and sends nothing more; neither does the sweep.
    expect((await call(h, "POST", "/v1/answers", answer)).status).toBe(409);
    h.clock.t += 5 * 60_000;
    await h.running.relay.sweep();
    expect(sentKinds()).toEqual(["signin", "signin-done"]);
  });

  it("sends a done push when the request is denied", async () => {
    const pair = await pairOverRelay(h, undefined, true);
    const q = await post(pair);
    await call(
      h,
      "POST",
      "/v1/answers",
      sealAnswer(pair.phone, q, { status: "denied" }),
    );
    expect(sentKinds()).toEqual(["signin", "signin-done"]);
  });

  it("sends a done push from the sweep when the request expired, once", async () => {
    const pair = await pairOverRelay(h, undefined, true);
    const q = await post(pair);
    h.clock.t += 61_000;
    await h.running.relay.sweep();
    expect(h.push.sent).toHaveLength(2);
    expect(h.push.sent[1]).toHaveProperty("data", { kind: "signin-done", q });
    await h.running.relay.sweep();
    expect(h.push.sent).toHaveLength(2);
  });

  it("sends the done push when the expiry timer fires, and not again from the sweep", async () => {
    const pair = await pairOverRelay(h, undefined, true);
    const { q, body } = newRequest(pair.ext, { origin: "https://example.com" });
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      await h.running.relay.postRequest(body);
      await vi.advanceTimersByTimeAsync(59_000);
      expect(sentKinds()).toEqual(["signin"]);
      await vi.advanceTimersByTimeAsync(1_000);
    } finally {
      vi.useRealTimers();
    }
    expect(h.push.sent).toHaveLength(2);
    expect(h.push.sent[1]).toHaveProperty("data", { kind: "signin-done", q });
    h.clock.t += 61_000;
    await h.running.relay.sweep();
    expect(h.push.sent).toHaveLength(2);
  });

  it("does not fire the expiry timer for an answered request", async () => {
    const pair = await pairOverRelay(h, undefined, true);
    const { q, body } = newRequest(pair.ext, { origin: "https://example.com" });
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      await h.running.relay.postRequest(body);
      await h.running.relay.postAnswer(
        sealAnswer(pair.phone, q, { status: "denied" }),
      );
      await vi.advanceTimersByTimeAsync(120_000);
    } finally {
      vi.useRealTimers();
    }
    expect(sentKinds()).toEqual(["signin", "signin-done"]);
  });

  const cancelBody = (pair: PairedPair, q: string) => ({
    rid: pair.ext.rid,
    token: pair.ext.t,
    q,
  });

  it("cancel by the owner sends one done push, ends the request and the phone sees it gone", async () => {
    const pair = await pairOverRelay(h, undefined, true);
    const q = await post(pair);
    const wait = openWait(
      h,
      `/v1/requests/${q}/wait?rid=${pair.ext.rid}&token=${pair.ext.t}`,
    );
    await new Promise((r) => setTimeout(r, 50));
    const cancelled = await call(
      h,
      "DELETE",
      "/v1/requests",
      cancelBody(pair, q),
    );
    expect(cancelled.status).toBe(200);
    expect(h.push.sent).toHaveLength(2);
    expect(h.push.sent[1]).toHaveProperty("data", { kind: "signin-done", q });
    expect(await wait.first).toEqual({ type: "error", error: "cancelled" });
    const fetched = await call(h, "GET", `/v1/requests/${q}?${query(pair)}`);
    expect(fetched.status).toBe(404);
    const answer = sealAnswer(pair.phone, q, { status: "denied" });
    expect((await call(h, "POST", "/v1/answers", answer)).status).toBe(410);
    // Again, and the sweep: nothing more is sent.
    expect(
      (await call(h, "DELETE", "/v1/requests", cancelBody(pair, q))).status,
    ).toBe(200);
    h.clock.t += 5 * 60_000;
    await h.running.relay.sweep();
    expect(sentKinds()).toEqual(["signin", "signin-done"]);
  });

  it("refuses a cancel with a wrong token or from another pairing", async () => {
    const pair = await pairOverRelay(h, undefined, true);
    const other = await pairOverRelay(
      h,
      "ExponentPushToken[test-token-2]",
      true,
    );
    const q = await post(pair);
    const wrong = await call(h, "DELETE", "/v1/requests", {
      ...cancelBody(pair, q),
      token: other.ext.t,
    });
    expect(wrong.status).toBe(401);
    const foreign = await call(
      h,
      "DELETE",
      "/v1/requests",
      cancelBody(other, q),
    );
    expect(foreign.status).toBe(200);
    expect(
      (await call(h, "DELETE", "/v1/requests", { rid: pair.ext.rid })).status,
    ).toBe(400);
    expect(sentKinds()).toEqual(["signin"]);
    const fetched = await call(h, "GET", `/v1/requests/${q}?${query(pair)}`);
    expect(fetched.status).toBe(200);
  });

  it("cancel after an answer or after expiry sends nothing", async () => {
    const pair = await pairOverRelay(h, undefined, true);
    const q = await post(pair);
    await call(
      h,
      "POST",
      "/v1/answers",
      sealAnswer(pair.phone, q, { status: "denied" }),
    );
    expect(
      (await call(h, "DELETE", "/v1/requests", cancelBody(pair, q))).status,
    ).toBe(200);
    expect(sentKinds()).toEqual(["signin", "signin-done"]);

    const { q: q2, body } = newRequest(pair.ext, {
      origin: "https://example.com",
    });
    await call(h, "POST", "/v1/requests", body);
    await expect.poll(() => h.push.sent.length).toBe(3);
    h.clock.t += 61_000;
    await h.running.relay.sweep();
    expect(h.push.sent).toHaveLength(4);
    expect(
      (await call(h, "DELETE", "/v1/requests", cancelBody(pair, q2))).status,
    ).toBe(200);
    const unknown = newRequest(pair.ext, { origin: "https://example.com" });
    expect(
      (await call(h, "DELETE", "/v1/requests", cancelBody(pair, unknown.q)))
        .status,
    ).toBe(200);
    expect(h.push.sent).toHaveLength(4);
  });

  it("sends no done push to a pairing that is not self-presenting", async () => {
    const pair = await pairOverRelay(h);
    const { q, body } = newRequest(pair.ext, { origin: "https://example.com" });
    await call(h, "POST", "/v1/requests", body);
    await expect.poll(() => h.push.sent.length).toBe(1);
    await call(
      h,
      "POST",
      "/v1/answers",
      sealAnswer(pair.phone, q, { status: "denied" }),
    );
    const second = newRequest(pair.ext, { origin: "https://example.com" });
    await call(h, "POST", "/v1/requests", second.body);
    h.clock.t += 61_000;
    await h.running.relay.sweep();
    expect(sentKinds()).toEqual(["display", "display"]);
  });

  it("logs a failed done push with a short reason only", async () => {
    const pair = await pairOverRelay(h, undefined, true);
    const q = await post(pair);
    h.push.send = async () => {
      throw new Error("expo push http 500");
    };
    await call(
      h,
      "POST",
      "/v1/answers",
      sealAnswer(pair.phone, q, { status: "denied" }),
    );
    const line = h.logs.find((l) => l.includes("done push failed"));
    expect(line).toContain("expo push http 500");
    expect(line).not.toContain(q);
    expect(line).not.toContain(pair.pushToken);
  });

  it("adds done_sent to a database from before it and keeps its requests", async () => {
    const dir = mkdtempSync(join(tmpdir(), "zarkey-migrate-"));
    const path = join(dir, "old.db");
    try {
      const old = new DatabaseSync(path);
      old.exec(
        `CREATE TABLE requests (q TEXT PRIMARY KEY, rid TEXT NOT NULL, env TEXT NOT NULL, answer TEXT, expires_at INTEGER NOT NULL);
         INSERT INTO requests VALUES ('q1', 'r1', '{}', NULL, 10);`,
      );
      old.close();
      for (let i = 0; i < 2; i++) {
        const store = new SqliteStore(path);
        expect(await store.claimExpiredDone(100)).toEqual(
          i === 0 ? [{ q: "q1", rid: "r1" }] : [],
        );
        expect(await store.claimDone("q1")).toBeNull();
        store.close();
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("pairings", () => {
  it("refuses to re-register an existing rid and updates the push token with the token", async () => {
    const pair = await pairOverRelay(h);
    const again = await call(h, "POST", "/v1/pairings", {
      ...pair.registration,
      pushToken: "ExponentPushToken[other]",
    });
    expect(again.status).toBe(409);

    const bad = await call(h, "POST", "/v1/pairings/push", {
      rid: pair.phone.rid,
      token: "A".repeat(43),
      pushToken: "ExponentPushToken[other]",
    });
    expect(bad.status).toBe(401);

    const ok = await call(h, "POST", "/v1/pairings/push", {
      rid: pair.phone.rid,
      token: pair.phone.t,
      pushToken: "ExponentPushToken[other]",
    });
    expect(ok.status).toBe(200);

    const { body } = newRequest(pair.ext, { origin: "https://example.com" });
    await call(h, "POST", "/v1/requests", body);
    await expect.poll(() => h.push.sent.length).toBe(1);
    expect(h.push.sent[0]?.to).toBe("ExponentPushToken[other]");
  });

  it("refuses requests once the pairing is removed", async () => {
    const pair = await pairOverRelay(h);
    const wrong = await call(h, "DELETE", "/v1/pairings", {
      rid: pair.phone.rid,
      token: "A".repeat(43),
    });
    expect(wrong.status).toBe(401);

    const removed = await call(h, "DELETE", "/v1/pairings", {
      rid: pair.phone.rid,
      token: pair.phone.t,
    });
    expect(removed.status).toBe(200);

    const { body } = newRequest(pair.ext, { origin: "https://example.com" });
    const after = await call(h, "POST", "/v1/requests", body);
    expect(after).toEqual({ status: 401, json: { error: "bad_token" } });
  });
});

describe("request failures", () => {
  it("answers 401 for a wrong token", async () => {
    const pair = await pairOverRelay(h);
    const { body } = newRequest(pair.ext, { origin: "https://example.com" });
    const response = await call(h, "POST", "/v1/requests", {
      ...body,
      token: "A".repeat(43),
    });
    expect(response).toEqual({ status: 401, json: { error: "bad_token" } });
    expect(h.push.sent).toHaveLength(0);

    const { q, body: ok } = newRequest(pair.ext, {
      origin: "https://example.com",
    });
    await call(h, "POST", "/v1/requests", ok);
    const fetched = await call(
      h,
      "GET",
      `/v1/requests/${q}?rid=${pair.phone.rid}&token=${"A".repeat(43)}`,
    );
    expect(fetched.status).toBe(401);
  });

  it("answers 409 for a repeated request id", async () => {
    const pair = await pairOverRelay(h);
    const { body } = newRequest(pair.ext, { origin: "https://example.com" });
    expect((await call(h, "POST", "/v1/requests", body)).status).toBe(202);
    const again = await call(h, "POST", "/v1/requests", body);
    expect(again).toEqual({ status: 409, json: { error: "replayed" } });
  });

  it("remembers a request id for at least 10 minutes", async () => {
    const pair = await pairOverRelay(h);
    const { body } = newRequest(pair.ext, { origin: "https://example.com" });
    await call(h, "POST", "/v1/requests", body);
    h.clock.t += 9 * 60_000;
    expect((await call(h, "POST", "/v1/requests", body)).status).toBe(409);
  });

  it("answers 410 when the answer comes after 60 seconds", async () => {
    const pair = await pairOverRelay(h);
    const { q, body } = newRequest(pair.ext, { origin: "https://example.com" });
    await call(h, "POST", "/v1/requests", body);
    h.clock.t += 61_000;
    const fetched = await call(h, "GET", `/v1/requests/${q}?${query(pair)}`);
    expect(fetched.status).toBe(404);
    const late = await call(
      h,
      "POST",
      "/v1/answers",
      sealAnswer(pair.phone, q, { status: "denied" }),
    );
    expect(late).toEqual({ status: 410, json: { error: "expired" } });
  });

  it("answers 410 after the sweep removed the expired request", async () => {
    const pair = await pairOverRelay(h);
    const { q, body } = newRequest(pair.ext, { origin: "https://example.com" });
    await call(h, "POST", "/v1/requests", body);
    h.clock.t += 61_000;
    await h.running.relay.sweep();
    const late = await call(
      h,
      "POST",
      "/v1/answers",
      sealAnswer(pair.phone, q, { status: "denied" }),
    );
    expect(late.status).toBe(410);
  });

  it("limits to 30 requests an hour and allows more later", async () => {
    const pair = await pairOverRelay(h);
    for (let i = 0; i < 30; i++) {
      const { body } = newRequest(pair.ext, { origin: "https://example.com" });
      expect((await call(h, "POST", "/v1/requests", body)).status).toBe(202);
    }
    const { body } = newRequest(pair.ext, { origin: "https://example.com" });
    const over = await call(h, "POST", "/v1/requests", body);
    expect(over).toEqual({ status: 429, json: { error: "rate_limited" } });

    h.clock.t += 60 * 60_000 + 1;
    const later = newRequest(pair.ext, { origin: "https://example.com" });
    expect((await call(h, "POST", "/v1/requests", later.body)).status).toBe(
      202,
    );
  });

  it("answers 400 for a body that does not match the schema", async () => {
    expect((await call(h, "POST", "/v1/requests", { rid: "x" })).status).toBe(
      400,
    );
    const response = await fetch(`${h.base}/v1/requests`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{not json",
    });
    expect(response.status).toBe(400);
  });

  it("answers 413 for a body over 32 KB", async () => {
    const response = await fetch(`${h.base}/v1/requests`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ pad: "x".repeat(33 * 1024) }),
    });
    expect(response.status).toBe(413);
    expect(await response.json()).toEqual({ error: "too_large" });
  });

  it("keeps the request fetchable when the push fails", async () => {
    const failing = await startHarness();
    try {
      const pair = await pairOverRelay(failing);
      failing.push.send = async () => {
        throw new Error("expo push http 500");
      };
      const { q, body } = newRequest(pair.ext, {
        origin: "https://example.com",
      });
      expect((await call(failing, "POST", "/v1/requests", body)).status).toBe(
        202,
      );
      const fetched = await call(
        failing,
        "GET",
        `/v1/requests/${q}?${query(pair)}`,
      );
      expect(fetched.status).toBe(200);
      await expect
        .poll(() => failing.logs.some((l) => l.includes("push failed")))
        .toBe(true);
    } finally {
      await failing.stop();
    }
  });
});

describe("pairing end time", () => {
  const origin = "https://example.com";

  const setExpiry = (
    pair: PairedPair,
    phoneToken: string,
    expiresAt: number | null,
  ) =>
    call(h, "POST", "/v1/pairings/expiry", {
      rid: pair.phone.rid,
      phoneToken,
      expiresAt,
    });

  const phoneTokenOf = (pair: PairedPair): string => {
    if (!pair.phone.pt) {
      throw new Error("pairing has no phone token");
    }
    return pair.phone.pt;
  };

  const postNew = (pair: PairedPair) => {
    const { body } = newRequest(pair.ext, { origin });
    return call(h, "POST", "/v1/requests", body);
  };

  it("refuses requests after the end time and the pairing is gone", async () => {
    const endsAt = h.clock.t + 10 * 60_000;
    const pair = await pairOverRelay(h, undefined, undefined, {
      expiresAt: endsAt,
    });
    expect((await postNew(pair)).status).toBe(202);

    h.clock.t = endsAt;
    expect(await postNew(pair)).toEqual({
      status: 410,
      json: { error: "pairing_ended" },
    });
    expect(await postNew(pair)).toEqual({
      status: 401,
      json: { error: "bad_token" },
    });
  });

  it("refuses an end time that is not in the future", async () => {
    const offer = createPairingOffer({
      relayUrl: h.base,
      browserName: "Brave",
    });
    const accepted = phoneAcceptPairing(
      phoneOpenOffer(offer.qr, offer.hello),
      "Pixel",
      "ExponentPushToken[x]",
      h.clock.t - 1,
    );
    expect(
      await call(h, "POST", "/v1/pairings", accepted.registration),
    ).toEqual({ status: 400, json: { error: "bad_expiry" } });
  });

  it("moves the end time with the phone-only token, and clears it", async () => {
    const pair = await pairOverRelay(h, undefined, undefined, {
      expiresAt: h.clock.t + 60_000,
    });
    const moved = h.clock.t + 10 * 60_000;
    expect(await setExpiry(pair, phoneTokenOf(pair), moved)).toEqual({
      status: 200,
      json: { ok: true },
    });

    h.clock.t += 2 * 60_000;
    expect((await postNew(pair)).status).toBe(202);

    expect(await setExpiry(pair, phoneTokenOf(pair), null)).toEqual({
      status: 200,
      json: { ok: true },
    });
    h.clock.t += 24 * 60 * 60_000;
    expect((await postNew(pair)).status).toBe(202);
  });

  it("refuses an end-time change with the browser token or a wrong phone token", async () => {
    const endsAt = h.clock.t + 60_000;
    const pair = await pairOverRelay(h, undefined, undefined, {
      expiresAt: endsAt,
    });
    const refused = { status: 401, json: { error: "bad_token" } };
    expect(await setExpiry(pair, pair.phone.t, null)).toEqual(refused);
    expect(await setExpiry(pair, "A".repeat(43), null)).toEqual(refused);

    h.clock.t = endsAt;
    expect((await postNew(pair)).status).toBe(410);
  });

  it("refuses an end-time change on a pairing made without a phone token", async () => {
    const pair = await pairOverRelay(h, undefined, undefined, {
      legacy: true,
    });
    expect(
      await setExpiry(pair, phoneTokenOf(pair), h.clock.t + 60_000),
    ).toEqual({
      status: 401,
      json: { error: "bad_token" },
    });
    expect((await postNew(pair)).status).toBe(202);
  });

  it("reports the end time and answers 410 after it", async () => {
    const endsAt = h.clock.t + 60_000;
    const pair = await pairOverRelay(h, undefined, undefined, {
      expiresAt: endsAt,
    });
    const status = () => call(h, "GET", `/v1/pairings/status?${query(pair)}`);
    expect(await status()).toEqual({
      status: 200,
      json: { expiresAt: endsAt },
    });

    h.clock.t = endsAt;
    expect(await status()).toEqual({
      status: 410,
      json: { error: "pairing_ended" },
    });
  });

  it("reports a null end time for a pairing that never ends", async () => {
    const pair = await pairOverRelay(h);
    expect(await call(h, "GET", `/v1/pairings/status?${query(pair)}`)).toEqual({
      status: 200,
      json: { expiresAt: null },
    });
  });

  it("sweep removes a pairing whose end time has passed", async () => {
    const endsAt = h.clock.t + 60_000;
    const pair = await pairOverRelay(h, undefined, undefined, {
      expiresAt: endsAt,
    });
    h.clock.t = endsAt;
    await h.running.relay.sweep();
    // Gone, so the browser token now fails as an unknown pairing (not 410).
    expect(await call(h, "GET", `/v1/pairings/status?${query(pair)}`)).toEqual({
      status: 401,
      json: { error: "bad_token" },
    });
  });

  it("sends one unpaired data push when a self-presenting pairing is removed", async () => {
    const pair = await pairOverRelay(h, undefined, true);
    const removed = await call(h, "DELETE", "/v1/pairings", {
      rid: pair.phone.rid,
      token: pair.ext.t,
    });
    expect(removed.status).toBe(200);
    expect(h.push.sent).toEqual([
      {
        to: pair.pushToken,
        data: { kind: "unpaired", rid: pair.phone.rid },
        priority: "high",
        _contentAvailable: true,
      },
    ]);
  });

  it("sends no unpaired push when a pairing that is not self-presenting is removed", async () => {
    const pair = await pairOverRelay(h);
    const removed = await call(h, "DELETE", "/v1/pairings", {
      rid: pair.phone.rid,
      token: pair.phone.t,
    });
    expect(removed.status).toBe(200);
    expect(h.push.sent).toEqual([]);
  });

  it("opens a database from before the end time, and its pairings never end", async () => {
    const dir = mkdtempSync(join(tmpdir(), "zarkey-migrate-"));
    const path = join(dir, "old.db");
    try {
      const old = new DatabaseSync(path);
      old.exec(
        `CREATE TABLE pairings (rid TEXT PRIMARY KEY, push_token TEXT NOT NULL, token_hash TEXT NOT NULL, created INTEGER NOT NULL, last_used INTEGER NOT NULL);
         INSERT INTO pairings VALUES ('r1', 'tok', 'hash', 1, 2);`,
      );
      old.close();
      for (let i = 0; i < 2; i++) {
        const store = new SqliteStore(path);
        expect(await store.getPairing("r1")).toMatchObject({
          expiresAt: null,
          phoneTokenHash: null,
        });
        await store.sweep(Number.MAX_SAFE_INTEGER);
        expect(await store.getPairing("r1")).not.toBeNull();
        store.close();
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("progress", () => {
  async function ask(pair: PairedPair): Promise<string> {
    const { q, body } = newRequest(pair.ext, { origin: "https://example.com" });
    expect((await call(h, "POST", "/v1/requests", body)).status).toBe(202);
    return q;
  }

  /** Opens the browser's wait and returns once the relay holds it. */
  async function listen(pair: PairedPair, q: string) {
    const wait = openWait(h, `/v1/requests/${q}/wait?${query(pair)}`);
    await vi.waitFor(() =>
      expect(h.running.relay["waiters"].get(`ans:${q}`)?.size).toBe(1),
    );
    return wait;
  }

  const matched = (pair: PairedPair, q: string) =>
    sealProgress(pair.phone, q, { status: "matched" });

  const post = (body: unknown) => call(h, "POST", "/v1/progress", body);

  const remembered = () => h.running.relay["progressed"].size;

  it("passes progress and then the answer to the same socket", async () => {
    const pair = await pairOverRelay(h, undefined, true);
    const q = await ask(pair);
    const wait = await listen(pair, q);
    const pushes = h.push.sent.length;

    expect(await post(matched(pair, q))).toEqual({
      status: 200,
      json: { ok: true },
    });
    const progress = await wait.first;
    expect(progress.type).toBe("progress");
    expect(
      extensionOpenProgress(pair.ext, q, progress.env as Envelope),
    ).toEqual({ status: "matched" });
    expect(wait.socket.readyState).toBe(WebSocket.OPEN);
    expect(h.push.sent).toHaveLength(pushes);
    expect(remembered()).toBe(1);

    await call(
      h,
      "POST",
      "/v1/answers",
      sealAnswer(pair.phone, q, { status: "saved" }),
    );
    await wait.closed;
    expect(wait.messages.map((m) => m.type)).toEqual(["progress", "answer"]);
    expect(
      extensionOpenAnswer(pair.ext, q, wait.messages[1]?.env as Envelope),
    ).toEqual({ status: "saved" });
    expect(remembered()).toBe(0);
  });

  it("still times out after progress", async () => {
    const pair = await pairOverRelay(h);
    const q = await ask(pair);
    h.clock.t += 59_000;
    const wait = await listen(pair, q);
    expect((await post(matched(pair, q))).status).toBe(200);
    await wait.closed;
    expect(wait.messages.map((m) => m.type)).toEqual(["progress", "timeout"]);
    await vi.waitFor(() => expect(remembered()).toBe(0));
  });

  it("still delivers a cancel after progress", async () => {
    const pair = await pairOverRelay(h);
    const q = await ask(pair);
    const wait = await listen(pair, q);
    await post(matched(pair, q));
    await call(h, "DELETE", "/v1/requests", {
      rid: pair.ext.rid,
      token: pair.ext.t,
      q,
    });
    await wait.closed;
    expect(wait.messages.map((m) => m.type)).toEqual(["progress", "error"]);
    expect(wait.messages[1]).toHaveProperty("error", "cancelled");
    expect(remembered()).toBe(0);
  });

  it("refuses a second progress", async () => {
    const pair = await pairOverRelay(h);
    const q = await ask(pair);
    const wait = await listen(pair, q);
    expect((await post(matched(pair, q))).status).toBe(200);
    expect(await post(matched(pair, q))).toEqual({
      status: 409,
      json: { error: "exists" },
    });
    await call(
      h,
      "POST",
      "/v1/answers",
      sealAnswer(pair.phone, q, { status: "denied" }),
    );
    await wait.closed;
    expect(wait.messages.map((m) => m.type)).toEqual(["progress", "answer"]);
  });

  it("succeeds with no one waiting and stores nothing", async () => {
    const pair = await pairOverRelay(h);
    const q = await ask(pair);
    expect((await post(matched(pair, q))).status).toBe(200);
    const wait = await listen(pair, q);
    await call(
      h,
      "POST",
      "/v1/answers",
      sealAnswer(pair.phone, q, { status: "denied" }),
    );
    await wait.closed;
    expect(wait.messages.map((m) => m.type)).toEqual(["answer"]);
  });

  it("refuses a wrong token and another pairing", async () => {
    const pair = await pairOverRelay(h);
    const other = await pairOverRelay(h, "ExponentPushToken[test-token-2]");
    const q = await ask(pair);
    const body = matched(pair, q);
    expect((await post({ ...body, token: other.phone.t })).status).toBe(401);
    expect(await post(matched(other, q))).toEqual({
      status: 404,
      json: { error: "not_found" },
    });
    expect((await post({ rid: body.rid, q })).status).toBe(400);
    expect(remembered()).toBe(0);
    expect((await post(body)).status).toBe(200);
  });

  it("refuses an unknown, answered or expired request", async () => {
    const pair = await pairOverRelay(h);
    const unknown = newRequest(pair.ext, { origin: "https://example.com" });
    expect((await post(matched(pair, unknown.q))).status).toBe(404);

    const answered = await ask(pair);
    await call(
      h,
      "POST",
      "/v1/answers",
      sealAnswer(pair.phone, answered, { status: "denied" }),
    );
    expect(await post(matched(pair, answered))).toEqual({
      status: 409,
      json: { error: "exists" },
    });

    const expired = await ask(pair);
    h.clock.t += 61_000;
    expect(await post(matched(pair, expired))).toEqual({
      status: 410,
      json: { error: "expired" },
    });
    await h.running.relay.sweep();
    expect((await post(matched(pair, expired))).status).toBe(410);
    expect(remembered()).toBe(0);
  });

  it("forgets the request when it expires with no one waiting", async () => {
    const pair = await pairOverRelay(h);
    const q = await ask(pair);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      await h.running.relay.postProgress(matched(pair, q));
      expect(remembered()).toBe(1);
      await vi.advanceTimersByTimeAsync(60_000);
    } finally {
      vi.useRealTimers();
    }
    expect(remembered()).toBe(0);
  });
});

describe("logging", () => {
  it("never logs tokens, push tokens, ids or envelopes", async () => {
    const pair = await pairOverRelay(h, "ExponentPushToken[secret-push]");
    const { q, body } = newRequest(pair.ext, { origin: "https://example.com" });
    await call(h, "POST", "/v1/requests", body);
    await call(h, "POST", "/v1/requests", { ...body, token: "A".repeat(43) });
    const wait = openWait(h, `/v1/requests/${q}/wait?${query(pair)}`);
    await call(h, "GET", `/v1/requests/${q}?${query(pair)}`);
    const progress = sealProgress(pair.phone, q, { status: "matched" });
    await call(h, "POST", "/v1/progress", progress);
    const answer = sealAnswer(pair.phone, q, {
      status: "approved",
      username: "someone",
      password: "hunter2-secret",
    });
    await call(h, "POST", "/v1/answers", answer);
    await wait.first;
    await wait.closed;
    await call(h, "POST", "/v1/pair/hello", { bad: true });
    await call(h, "DELETE", "/v1/pairings", {
      rid: pair.phone.rid,
      token: pair.phone.t,
    });

    expect(h.logs.length).toBeGreaterThan(5);
    const text = h.logs.join("\n");
    const secrets = [
      pair.phone.t,
      pair.phone.rid,
      pair.registration.tokenHash,
      "secret-push",
      q,
      body.env.c,
      body.env.n,
      answer.env.c,
      answer.env.n,
      progress.env.c,
      progress.env.n,
      "hunter2-secret",
      "A".repeat(43),
      pair.phone.pairKey,
    ];
    for (const secret of secrets) {
      expect(text).not.toContain(secret);
    }
    // Only the allowed fields appear on request lines.
    for (const line of h.logs) {
      const entry = JSON.parse(line) as Record<string, unknown>;
      if (entry.msg === "http") {
        expect(Object.keys(entry).sort()).toEqual(
          ["level", "method", "ms", "msg", "path", "status", "t"].sort(),
        );
      }
    }
  });
});
