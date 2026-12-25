import { describe, expect, it } from "vitest";
import { buildAd, seal, sha256Bytes } from "./crypto.ts";
import {
  AnswerPost,
  b64urlDecode,
  b64urlEncode,
  checkRelayUrl,
  createPairingOffer,
  decoyNumbers,
  type Envelope,
  EnvelopeSchema,
  extensionCompletePairing,
  extensionOpenAnswer,
  extensionOpenProgress,
  formatPairingQr,
  matchNumber,
  newRequest,
  PairingHelloPost,
  PairingPhonePost,
  ProgressPost,
  pairingCode,
  parsePairingQr,
  phoneAcceptPairing,
  phoneOpenOffer,
  phoneOpenRequest,
  RELAY_MIN_PROTOCOL,
  RELAY_PROTOCOL,
  RegisterPush,
  RelayInfo,
  RelayUrlError,
  RequestPlaintext,
  RequestPost,
  relayCompatibility,
  SetPairingExpiry,
  sealAnswer,
  sealProgress,
  UpdatePush,
} from "./index.ts";

const RELAY = "https://zarkey-relay.zarrx.com";

function pair() {
  const ext = createPairingOffer({ relayUrl: RELAY, browserName: "Brave" });
  const opened = phoneOpenOffer(ext.qr, ext.hello);
  const phone = phoneAcceptPairing(
    opened,
    "Pixel",
    "ExponentPushToken[abc]",
    null,
  );
  const extRecord = extensionCompletePairing(ext.state, phone.phoneMessage);
  return { ext, opened, phone, extRecord };
}

function tamper(env: Envelope): Envelope {
  const bytes = b64urlDecode(env.c);
  bytes[0] ^= 1;
  return { ...env, c: b64urlEncode(bytes) };
}

describe("base64url", () => {
  const vectors: [string, string][] = [
    ["", ""],
    ["f", "Zg"],
    ["fo", "Zm8"],
    ["foo", "Zm9v"],
    ["foob", "Zm9vYg"],
    ["fooba", "Zm9vYmE"],
    ["foobar", "Zm9vYmFy"],
  ];
  for (const [text, enc] of vectors) {
    it(`round trips ${JSON.stringify(text)}`, () => {
      const bytes = new TextEncoder().encode(text);
      expect(b64urlEncode(bytes)).toBe(enc);
      expect(b64urlDecode(enc)).toEqual(bytes);
    });
  }

  it("uses the url alphabet", () => {
    expect(b64urlEncode(new Uint8Array([0xfb, 0xff, 0xfe]))).toBe("-__-");
  });

  it("rejects bad input", () => {
    expect(() => b64urlDecode("Zg==")).toThrow();
    expect(() => b64urlDecode("a")).toThrow();
    expect(() => b64urlDecode("Zh")).toThrow();
    expect(() => b64urlDecode("Zm+v")).toThrow();
  });
});

describe("pairing", () => {
  it("derives the same pair key and code on both sides", () => {
    const { ext, opened, phone, extRecord } = pair();
    expect(opened.browserName).toBe("Brave");
    expect(opened.code).toBe(ext.code);
    expect(phone.record.pairKey).toBe(extRecord.pairKey);
    expect(phone.record.rid).toBe(extRecord.rid);
    expect(phone.record.t).toBe(extRecord.t);
    expect(extRecord.deviceName).toBe("Pixel");
    expect(phone.record.browserName).toBe("Brave");
    expect(phone.record.ePk).toBe(ext.state.ePk);
  });

  it("builds wire bodies that match the schemas", () => {
    const { ext, phone } = pair();
    expect(RegisterPush.parse(phone.registration).rid).toBe(phone.record.rid);
    expect(
      PairingHelloPost.safeParse({ c: ext.state.c, env: ext.hello }).success,
    ).toBe(true);
    expect(
      PairingPhonePost.safeParse({ c: ext.state.c, env: phone.phoneMessage })
        .success,
    ).toBe(true);
  });

  it("accepts a push token update with the relay token and rejects one without", () => {
    const { phone } = pair();
    const update = {
      rid: phone.record.rid,
      token: phone.record.t,
      pushToken: "ExponentPushToken[def]",
    };
    expect(UpdatePush.safeParse(update).success).toBe(true);
    expect(
      UpdatePush.safeParse({ rid: update.rid, pushToken: update.pushToken })
        .success,
    ).toBe(false);
  });

  it("gives different pairings different keys", () => {
    expect(pair().phone.record.pairKey).not.toBe(pair().phone.record.pairKey);
  });

  it("rejects a hello opened with another offer's secret", () => {
    const a = createPairingOffer({ relayUrl: RELAY, browserName: "Brave" });
    const b = createPairingOffer({ relayUrl: RELAY, browserName: "Brave" });
    expect(() => phoneOpenOffer(a.qr, b.hello)).toThrow();
  });

  it("rejects a phone message sealed for another channel", () => {
    const a = pair();
    const b = pair();
    expect(() =>
      extensionCompletePairing(a.ext.state, b.phone.phoneMessage),
    ).toThrow();
  });

  it("rejects a tampered hello and phone message", () => {
    const { ext, phone } = pair();
    expect(() => phoneOpenOffer(ext.qr, tamper(ext.hello))).toThrow();
    expect(() =>
      extensionCompletePairing(ext.state, tamper(phone.phoneMessage)),
    ).toThrow();
  });

  it("does not accept the hello as a phone message", () => {
    const { ext } = pair();
    expect(() => extensionCompletePairing(ext.state, ext.hello)).toThrow();
  });
});

describe("pairing code", () => {
  it("uses only the Crockford alphabet in XXX XXX form", () => {
    for (let i = 0; i < 200; i++) {
      const s = b64urlEncode(crypto.getRandomValues(new Uint8Array(32)));
      expect(pairingCode(s)).toMatch(
        /^[0-9A-HJKMNP-TV-Z]{3} [0-9A-HJKMNP-TV-Z]{3}$/,
      );
    }
  });

  it("is deterministic", () => {
    const s = b64urlEncode(new Uint8Array(32).fill(7));
    expect(pairingCode(s)).toBe(pairingCode(s));
  });
});

describe("pairing QR", () => {
  it("round trips", () => {
    const { ext } = pair();
    const parsed = parsePairingQr(ext.qr);
    expect(parsed.relayUrl).toBe(RELAY);
    expect(parsed.c).toBe(ext.state.c);
    expect(parsed.ePk).toBe(ext.state.ePk);
    expect(parsed.s).toBe(ext.state.s);
    expect(formatPairingQr(parsed)).toBe(ext.qr);
  });

  it("allows http only for localhost", () => {
    const { ext } = pair();
    const good = ext.qr.replace(
      encodeURIComponent(RELAY),
      encodeURIComponent("http://localhost:8787"),
    );
    expect(parsePairingQr(good).relayUrl).toBe("http://localhost:8787");
    const loop = ext.qr.replace(
      encodeURIComponent(RELAY),
      encodeURIComponent("http://127.0.0.1:8787"),
    );
    expect(parsePairingQr(loop).relayUrl).toBe("http://127.0.0.1:8787");
    const bad = ext.qr.replace(
      encodeURIComponent(RELAY),
      encodeURIComponent("http://example.com"),
    );
    expect(() => parsePairingQr(bad)).toThrow();
    expect(() =>
      createPairingOffer({ relayUrl: "http://example.com", browserName: "B" }),
    ).toThrow();
  });

  it("rejects garbage, bad versions, bad lengths and extra fields", () => {
    const { ext } = pair();
    expect(() => parsePairingQr("")).toThrow();
    expect(() => parsePairingQr("hello")).toThrow();
    expect(() => parsePairingQr("https://example.com")).toThrow();
    expect(() => parsePairingQr("zarkey-pair:1?")).toThrow();
    expect(() =>
      parsePairingQr(ext.qr.replace("zarkey-pair:1", "zarkey-pair:2")),
    ).toThrow();
    expect(() => parsePairingQr(`${ext.qr}&x=1`)).toThrow();
    expect(() => parsePairingQr(`${ext.qr}&s=${ext.state.s}`)).toThrow();
    expect(() =>
      parsePairingQr(ext.qr.replace(/&c=[^&]*/, "&c=AAAA")),
    ).toThrow();
    expect(() =>
      parsePairingQr(ext.qr.replace(/&k=[^&]*/, "&k=AAAA")),
    ).toThrow();
    expect(() =>
      parsePairingQr(ext.qr.replace(/&s=[^&]*/, "&s=AAAA")),
    ).toThrow();
  });
});

describe("request and answer", () => {
  it("runs the full happy path", () => {
    const { phone, extRecord } = pair();
    const { q, body } = newRequest(extRecord, {
      origin: "https://example.com",
    });
    expect(RequestPost.safeParse(body).success).toBe(true);
    expect(body.rid).toBe(phone.record.rid);
    expect(body.token).toBe(phone.record.t);

    const req = phoneOpenRequest(phone.record, q, body.env);
    expect(req.origin).toBe("https://example.com");

    expect(matchNumber(phone.record.pairKey, q)).toBe(
      matchNumber(extRecord.pairKey, q),
    );

    const ans = sealAnswer(phone.record, q, {
      status: "approved",
      username: "me@example.com",
      password: "hunter2",
    });
    expect(AnswerPost.safeParse(ans).success).toBe(true);
    expect(extensionOpenAnswer(extRecord, q, ans.env)).toEqual({
      status: "approved",
      username: "me@example.com",
      password: "hunter2",
    });

    const denied = sealAnswer(phone.record, q, { status: "denied" });
    expect(extensionOpenAnswer(extRecord, q, denied.env)).toEqual({
      status: "denied",
    });
  });

  it("round trips a code request and a code answer", () => {
    const { phone, extRecord } = pair();
    const { q, body } = newRequest(extRecord, {
      origin: "https://example.com",
      kind: "code",
    });
    expect(phoneOpenRequest(phone.record, q, body.env).kind).toBe("code");
    const ans = sealAnswer(phone.record, q, { status: "code", code: "482913" });
    expect(extensionOpenAnswer(extRecord, q, ans.env)).toEqual({
      status: "code",
      code: "482913",
    });
  });

  it("round trips a signup request with and without a username", () => {
    const { phone, extRecord } = pair();
    const withName = newRequest(extRecord, {
      origin: "https://example.com",
      kind: "signup",
      username: "me@example.com",
    });
    const opened = phoneOpenRequest(
      phone.record,
      withName.q,
      withName.body.env,
    );
    expect(opened.kind).toBe("signup");
    expect(opened.username).toBe("me@example.com");

    const without = newRequest(extRecord, {
      origin: "https://example.com",
      kind: "signup",
    });
    const openedBare = phoneOpenRequest(
      phone.record,
      without.q,
      without.body.env,
    );
    expect(openedBare.kind).toBe("signup");
    expect(openedBare.username).toBeUndefined();
  });

  it("round trips a created answer and rejects a tampered one", () => {
    const { phone, extRecord } = pair();
    const { q } = newRequest(extRecord, {
      origin: "https://example.com",
      kind: "signup",
    });
    const ans = sealAnswer(phone.record, q, {
      status: "created",
      username: "me@example.com",
      password: "s3cret-pass",
    });
    expect(AnswerPost.safeParse(ans).success).toBe(true);
    expect(extensionOpenAnswer(extRecord, q, ans.env)).toEqual({
      status: "created",
      username: "me@example.com",
      password: "s3cret-pass",
    });
    expect(() => extensionOpenAnswer(extRecord, q, tamper(ans.env))).toThrow();
    expect(() =>
      sealAnswer(phone.record, q, {
        status: "created",
        username: "",
        password: "x",
      }),
    ).toThrow();
  });

  it("reads a request without kind as login", () => {
    expect(
      RequestPlaintext.parse({ origin: "https://a.test", time: 1 }).kind,
    ).toBe("login");
    const { phone, extRecord } = pair();
    const { q, body } = newRequest(extRecord, { origin: "https://a.test" });
    expect(phoneOpenRequest(phone.record, q, body.env).kind).toBe("login");
  });

  it("rejects a malformed code and a tampered code answer", () => {
    const { phone, extRecord } = pair();
    const { q } = newRequest(extRecord, { origin: "https://a.test" });
    for (const code of ["123", "12345678901", "12 345", "12-34", ""]) {
      expect(() =>
        sealAnswer(phone.record, q, { status: "code", code }),
      ).toThrow();
    }
    const ans = sealAnswer(phone.record, q, { status: "code", code: "123456" });
    expect(() => extensionOpenAnswer(extRecord, q, tamper(ans.env))).toThrow();
  });

  it("rejects tampered ciphertext", () => {
    const { phone, extRecord } = pair();
    const { q, body } = newRequest(extRecord, { origin: "https://a.test" });
    expect(() => phoneOpenRequest(phone.record, q, tamper(body.env))).toThrow();
    const ans = sealAnswer(phone.record, q, { status: "denied" });
    expect(() => extensionOpenAnswer(extRecord, q, tamper(ans.env))).toThrow();
  });

  it("rejects an answer opened as a request and the reverse", () => {
    const { phone, extRecord } = pair();
    const { q, body } = newRequest(extRecord, { origin: "https://a.test" });
    const ans = sealAnswer(phone.record, q, { status: "denied" });
    expect(() => phoneOpenRequest(phone.record, q, ans.env)).toThrow();
    expect(() => extensionOpenAnswer(extRecord, q, body.env)).toThrow();
  });

  it("rejects a different request id or pairing", () => {
    const a = pair();
    const b = pair();
    const { q, body } = newRequest(a.extRecord, { origin: "https://a.test" });
    const other = newRequest(a.extRecord, { origin: "https://a.test" }).q;
    expect(() => phoneOpenRequest(a.phone.record, other, body.env)).toThrow();
    expect(() => phoneOpenRequest(b.phone.record, q, body.env)).toThrow();
  });

  it("rejects a wrong pair key", () => {
    const { phone, extRecord } = pair();
    const wrong = { ...phone.record, pairKey: pair().phone.record.pairKey };
    const { q, body } = newRequest(extRecord, { origin: "https://a.test" });
    expect(() => phoneOpenRequest(wrong, q, body.env)).toThrow();
  });

  it("rejects an expired or future-dated request", () => {
    const { phone, extRecord } = pair();
    const now = 1_800_000_000_000;
    const { q, body } = newRequest(
      extRecord,
      { origin: "https://a.test" },
      now,
    );
    expect(
      phoneOpenRequest(phone.record, q, body.env, now + 59_000).origin,
    ).toBe("https://a.test");
    expect(() =>
      phoneOpenRequest(phone.record, q, body.env, now + 61_000),
    ).toThrow();
    expect(() =>
      phoneOpenRequest(phone.record, q, body.env, now - 61_000),
    ).toThrow();
  });
});

describe("save request", () => {
  const origin = "https://example.com";

  it("round trips with and without a username, and a saved answer", () => {
    const { phone, extRecord } = pair();
    const withName = newRequest(extRecord, {
      origin,
      kind: "save",
      username: "me@example.com",
      password: "s3cret-pass",
    });
    const opened = phoneOpenRequest(
      phone.record,
      withName.q,
      withName.body.env,
    );
    expect(opened.kind).toBe("save");
    expect(opened.username).toBe("me@example.com");
    expect(opened.password).toBe("s3cret-pass");

    const without = newRequest(extRecord, {
      origin,
      kind: "save",
      password: "s3cret-pass",
    });
    const bare = phoneOpenRequest(phone.record, without.q, without.body.env);
    expect(bare.username).toBeUndefined();
    expect(bare.password).toBe("s3cret-pass");

    const ans = sealAnswer(phone.record, without.q, { status: "saved" });
    expect(extensionOpenAnswer(extRecord, without.q, ans.env)).toEqual({
      status: "saved",
    });
  });

  it("needs a password of 1 to 1024 characters", () => {
    const base = { origin, time: 1, kind: "save" };
    expect(RequestPlaintext.safeParse(base).success).toBe(false);
    for (const password of ["", "x".repeat(1025)]) {
      expect(RequestPlaintext.safeParse({ ...base, password }).success).toBe(
        false,
      );
    }
    expect(
      RequestPlaintext.safeParse({ ...base, password: "x".repeat(1024) })
        .success,
    ).toBe(true);
  });

  const multiline = ["one\ntwo", "one\rtwo", "one\n"];

  it("refuses a password with a line break", () => {
    for (const password of multiline) {
      expect(
        RequestPlaintext.safeParse({ origin, time: 1, kind: "save", password })
          .success,
      ).toBe(false);
    }
  });

  it("refuses a sealed password with a line break when the phone opens it", () => {
    const { phone } = pair();
    const q = b64urlEncode(new Uint8Array(16).fill(3));
    for (const password of multiline) {
      // Sealed by hand, as a sender that skips the check would.
      const env = seal(
        b64urlDecode(phone.record.pairKey),
        { origin, time: Date.now(), kind: "save", password },
        buildAd("req", b64urlDecode(phone.record.rid), b64urlDecode(q)),
      );
      expect(() => phoneOpenRequest(phone.record, q, env)).toThrow(/password/);
    }
  });

  it("passes spaces, tabs and non-ASCII characters unchanged", () => {
    const { phone, extRecord } = pair();
    const password = "  pa ss\tw\u00f6rd \u20ac\u5bc6  ";
    const { q, body } = newRequest(extRecord, {
      origin,
      kind: "save",
      password,
    });
    expect(phoneOpenRequest(phone.record, q, body.env).password).toBe(password);
  });

  it("refuses a password on any other kind", () => {
    const base = { origin, time: 1, password: "x" };
    expect(RequestPlaintext.safeParse(base).success).toBe(false);
    for (const kind of ["login", "code", "signup"]) {
      expect(RequestPlaintext.safeParse({ ...base, kind }).success).toBe(false);
    }
  });

  it("fits the envelope at its largest", () => {
    const { phone, extRecord } = pair();
    // A browser origin is ASCII. The other fields may hold anything: a control
    // character takes six bytes in JSON, the euro sign three bytes in UTF-8.
    for (const char of ["\u0001", "\u20ac", '"', "\ud800"]) {
      const { q, body } = newRequest(extRecord, {
        origin: `https://${"a".repeat(2040)}`,
        kind: "save",
        username: char.repeat(256),
        password: char.repeat(1024),
        client: {
          browser: char.repeat(40),
          browserVersion: char.repeat(40),
          extensionVersion: char.repeat(40),
        },
      });
      expect(EnvelopeSchema.safeParse(body.env).success).toBe(true);
      expect(phoneOpenRequest(phone.record, q, body.env).password).toBe(
        char.repeat(1024),
      );
    }
  });
});

describe("progress", () => {
  it("round trips and matches the wire schema", () => {
    const { phone, extRecord } = pair();
    const { q } = newRequest(extRecord, { origin: "https://a.test" });
    const body = sealProgress(phone.record, q, { status: "matched" });
    expect(ProgressPost.safeParse(body).success).toBe(true);
    expect(body.rid).toBe(phone.record.rid);
    expect(body.token).toBe(phone.record.t);
    expect(extensionOpenProgress(extRecord, q, body.env)).toEqual({
      status: "matched",
    });
  });

  it("is never opened as an answer or a request, nor the reverse", () => {
    const { phone, extRecord } = pair();
    const { q, body } = newRequest(extRecord, { origin: "https://a.test" });
    const progress = sealProgress(phone.record, q, { status: "matched" });
    const answer = sealAnswer(phone.record, q, { status: "saved" });
    expect(() => extensionOpenAnswer(extRecord, q, progress.env)).toThrow();
    expect(() => phoneOpenRequest(phone.record, q, progress.env)).toThrow();
    expect(() => extensionOpenProgress(extRecord, q, answer.env)).toThrow();
    expect(() => extensionOpenProgress(extRecord, q, body.env)).toThrow();
  });

  it("is bound to its request id and pairing", () => {
    const a = pair();
    const b = pair();
    const { q } = newRequest(a.extRecord, { origin: "https://a.test" });
    const other = newRequest(a.extRecord, { origin: "https://a.test" }).q;
    const { env } = sealProgress(a.phone.record, q, { status: "matched" });
    expect(() => extensionOpenProgress(a.extRecord, other, env)).toThrow();
    expect(() => extensionOpenProgress(b.extRecord, q, env)).toThrow();
    // The same key with another rid: the rid alone must break it.
    const moved = { ...a.extRecord, rid: b.extRecord.rid };
    expect(() => extensionOpenProgress(moved, q, env)).toThrow();
  });
});

describe("client info", () => {
  const client = {
    browser: "Brave",
    browserVersion: "1.86",
    extensionVersion: "0.1.113",
  };

  it("travels in the hello and lands in the phone record", () => {
    const ext = createPairingOffer({
      relayUrl: RELAY,
      browserName: "Brave on Linux",
      client,
    });
    const opened = phoneOpenOffer(ext.qr, ext.hello);
    expect(opened.client).toEqual(client);
    const phone = phoneAcceptPairing(opened, "Pixel", "", null);
    expect(phone.record.client).toEqual(client);
  });

  it("travels in every request", () => {
    const { phone, extRecord } = pair();
    const { q, body } = newRequest(extRecord, {
      origin: "https://a.test",
      client,
    });
    expect(phoneOpenRequest(phone.record, q, body.env).client).toEqual(client);
  });

  it("is absent from a hello and a request from an old extension", () => {
    const { opened, phone, extRecord } = pair();
    expect(opened.client).toBeUndefined();
    expect(phone.record.client).toBeUndefined();
    const { q, body } = newRequest(extRecord, { origin: "https://a.test" });
    expect(phoneOpenRequest(phone.record, q, body.env).client).toBeUndefined();
  });

  it("trims, cuts to 40 characters and drops empty values when sending", () => {
    const { phone, extRecord } = pair();
    const { q, body } = newRequest(extRecord, {
      origin: "https://a.test",
      client: {
        browser: "  Brave  ",
        browserVersion: "x".repeat(60),
        extensionVersion: "   ",
      },
    });
    expect(phoneOpenRequest(phone.record, q, body.env).client).toEqual({
      browser: "Brave",
      browserVersion: "x".repeat(40),
    });
    const none = newRequest(extRecord, {
      origin: "https://a.test",
      client: { browser: "" },
    });
    expect(
      phoneOpenRequest(phone.record, none.q, none.body.env).client,
    ).toBeUndefined();
  });

  it("never fails a message when client is malformed or has unknown keys", () => {
    const base = { origin: "https://a.test", time: 1 };
    expect(RequestPlaintext.parse({ ...base, client: "Brave" }).client).toBe(
      undefined,
    );
    expect(
      RequestPlaintext.parse({
        ...base,
        client: { browser: 5, browserVersion: "y".repeat(41), os: "Linux" },
      }).client,
    ).toEqual({});
    expect(
      RequestPlaintext.parse({
        ...base,
        client: { browser: "Brave", future: { a: 1 } },
      }).client,
    ).toEqual({ browser: "Brave" });
    expect(
      RequestPlaintext.parse({ ...base, somethingNew: true }),
    ).not.toHaveProperty("somethingNew");
  });
});

describe("match number", () => {
  it("is deterministic, in range and differs across request ids", () => {
    const { extRecord } = pair();
    const qs = Array.from({ length: 40 }, () =>
      b64urlEncode(crypto.getRandomValues(new Uint8Array(16))),
    );
    const numbers = qs.map((q) => matchNumber(extRecord.pairKey, q));
    for (const [i, n] of numbers.entries()) {
      expect(n).toBeGreaterThanOrEqual(10);
      expect(n).toBeLessThanOrEqual(99);
      expect(matchNumber(extRecord.pairKey, qs[i])).toBe(n);
    }
    expect(new Set(numbers).size).toBeGreaterThan(10);
  });
});

describe("decoys", () => {
  it("are unique, in range and include the correct number", () => {
    for (let i = 0; i < 300; i++) {
      const correct = 10 + (i % 90);
      const result = decoyNumbers(correct);
      expect(result).toHaveLength(3);
      expect(new Set(result).size).toBe(3);
      expect(result).toContain(correct);
      for (const n of result) {
        expect(n).toBeGreaterThanOrEqual(10);
        expect(n).toBeLessThanOrEqual(99);
      }
    }
  });

  it("does not always put the correct number first", () => {
    const positions = new Set<number>();
    for (let i = 0; i < 100; i++) {
      positions.add(decoyNumbers(50).indexOf(50));
    }
    expect(positions.size).toBe(3);
  });
});

describe("pairing end time", () => {
  const rid = b64urlEncode(new Uint8Array(16).fill(1));
  const phoneToken = b64urlEncode(new Uint8Array(32).fill(2));

  function acceptWithEnd(expiresAt: number | null) {
    const ext = createPairingOffer({ relayUrl: RELAY, browserName: "Brave" });
    const opened = phoneOpenOffer(ext.qr, ext.hello);
    return {
      ext,
      phone: phoneAcceptPairing(opened, "Pixel", "tok", expiresAt),
    };
  }

  it("registration carries the phone token hash and a number end time", () => {
    const expiresAt = 1_800_000_000_000;
    const { phone } = acceptWithEnd(expiresAt);
    expect(phone.record.pt).toBeDefined();
    const pt = b64urlDecode(phone.record.pt as string);
    expect(phone.registration.phoneTokenHash).toBe(
      b64urlEncode(sha256Bytes(pt)),
    );
    expect(phone.registration.expiresAt).toBe(expiresAt);
    expect(RegisterPush.parse(phone.registration).expiresAt).toBe(expiresAt);
  });

  it("registration carries null for never", () => {
    const { phone } = acceptWithEnd(null);
    expect(phone.registration.expiresAt).toBeNull();
    expect(RegisterPush.parse(phone.registration).expiresAt).toBeNull();
  });

  it("keeps pt out of the phone message the extension opens", () => {
    const { ext, phone } = acceptWithEnd(null);
    const pt = phone.record.pt as string;
    const extRecord = extensionCompletePairing(ext.state, phone.phoneMessage);
    expect(extRecord).not.toHaveProperty("pt");
    expect(JSON.stringify(phone.phoneMessage)).not.toContain(pt);
  });

  it("accepts a new end time, or null for never", () => {
    expect(
      SetPairingExpiry.safeParse({
        rid,
        phoneToken,
        expiresAt: 1_800_000_000_000,
      }).success,
    ).toBe(true);
    expect(
      SetPairingExpiry.safeParse({ rid, phoneToken, expiresAt: null }).success,
    ).toBe(true);
  });

  it("rejects a negative or non-integer end time", () => {
    expect(
      SetPairingExpiry.safeParse({ rid, phoneToken, expiresAt: -1 }).success,
    ).toBe(false);
    expect(
      SetPairingExpiry.safeParse({ rid, phoneToken, expiresAt: 1.5 }).success,
    ).toBe(false);
  });

  it("still accepts a registration without the new fields", () => {
    const { phone } = acceptWithEnd(null);
    expect(
      RegisterPush.safeParse({
        rid: phone.registration.rid,
        tokenHash: phone.registration.tokenHash,
        pushToken: phone.registration.pushToken,
      }).success,
    ).toBe(true);
  });
});

describe("checkRelayUrl", () => {
  const problem = (url: string) => {
    try {
      checkRelayUrl(url);
    } catch (error) {
      return error instanceof RelayUrlError ? error.problem : "other";
    }
    return null;
  };

  it("accepts https, with a port, a path and trailing slashes stripped", () => {
    expect(checkRelayUrl("https://relay.example.com")).toBe(
      "https://relay.example.com",
    );
    expect(checkRelayUrl("https://relay.example.com:8443/")).toBe(
      "https://relay.example.com:8443",
    );
    expect(checkRelayUrl("https://relay.example.com/zarkey//")).toBe(
      "https://relay.example.com/zarkey",
    );
  });

  it("accepts ports 1 and 65535 and refuses 0 and 65536", () => {
    expect(problem("https://relay.example.com:1")).toBeNull();
    expect(problem("https://relay.example.com:65535")).toBeNull();
    expect(problem("https://relay.example.com:0")).toBe("port");
    expect(problem("https://relay.example.com:65536")).toBe("port");
    expect(problem("https://relay.example.com:99999")).toBe("port");
  });

  it("allows plain http only for localhost and 127.0.0.1", () => {
    expect(checkRelayUrl("http://localhost:8787")).toBe(
      "http://localhost:8787",
    );
    expect(checkRelayUrl("http://127.0.0.1:8787/")).toBe(
      "http://127.0.0.1:8787",
    );
    expect(problem("http://relay.example.com")).toBe("scheme");
  });

  it("tells a malformed address from the other problems", () => {
    expect(problem("relay.example.com")).toBe("invalid");
    expect(problem("ftp://relay.example.com")).toBe("invalid");
    expect(problem("https://")).toBe("invalid");
    expect(problem("https://relay.example.com?x=1")).toBe("invalid");
    expect(problem("https://relay example.com")).toBe("invalid");
  });
});

describe("RelayInfo", () => {
  const good = {
    service: "zarkey-relay",
    protocol: RELAY_PROTOCOL,
    minProtocol: RELAY_MIN_PROTOCOL,
    version: "0.1.0",
  };

  it("accepts the relay answer", () => {
    expect(RelayInfo.safeParse(good).success).toBe(true);
  });

  it("accepts extra fields from a newer relay and strips them", () => {
    const parsed = RelayInfo.safeParse({ ...good, extra: true });
    expect(parsed.success).toBe(true);
    expect(parsed.data).toEqual(good);
  });

  it("rejects another service, a bad protocol and a missing field", () => {
    expect(RelayInfo.safeParse({ ...good, service: "other" }).success).toBe(
      false,
    );
    expect(RelayInfo.safeParse({ ...good, protocol: 0 }).success).toBe(false);
    expect(RelayInfo.safeParse({ ...good, protocol: 1.5 }).success).toBe(false);
    expect(RelayInfo.safeParse({ ...good, protocol: "1" }).success).toBe(false);
    expect(
      RelayInfo.safeParse({ service: good.service, protocol: 1 }).success,
    ).toBe(false);
  });

  it("rejects an info without minProtocol", () => {
    const { minProtocol: _omitted, ...rest } = good;
    expect(RelayInfo.safeParse(rest).success).toBe(false);
  });

  it("rejects a minProtocol above the protocol", () => {
    expect(
      RelayInfo.safeParse({ ...good, protocol: 2, minProtocol: 3 }).success,
    ).toBe(false);
  });
});

describe("relayCompatibility", () => {
  const info = RelayInfo.parse({
    service: "zarkey-relay",
    protocol: 3,
    minProtocol: 2,
    version: "1.0.0",
  });

  it("is ok inside the supported range", () => {
    expect(relayCompatibility(info, 2)).toBe("ok");
    expect(relayCompatibility(info, 3)).toBe("ok");
  });

  it("says the client is too old below the minimum", () => {
    expect(relayCompatibility(info, 1)).toBe("client-too-old");
    expect(relayCompatibility(info)).toBe("client-too-old");
  });

  it("says the relay is too old above its protocol", () => {
    expect(relayCompatibility(info, 4)).toBe("relay-too-old");
  });
});
