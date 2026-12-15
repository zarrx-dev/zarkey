import { describe, expect, it } from "vitest";
import {
  keyDisplayName,
  normalizeFingerprint,
  parseTrustedFile,
  seedFingerprints,
  untrustedRecipients,
} from "./trusted-keys-logic";

describe("keyDisplayName", () => {
  it("drops the email part", () => {
    expect(keyDisplayName("Trust Test <trust-test@zarkey.invalid>")).toBe(
      "Trust Test",
    );
  });
  it("falls back to the full user id, then the short id", () => {
    expect(keyDisplayName("<a@b.c>", "ABCD")).toBe("<a@b.c>");
    expect(keyDisplayName(null, "ABCD")).toBe("ABCD");
    expect(keyDisplayName(undefined)).toBeNull();
  });
});

describe("normalizeFingerprint", () => {
  it("upper-cases and drops spaces", () => {
    expect(normalizeFingerprint("7c1e 9a20\n44b8")).toBe("7C1E9A2044B8");
  });
});

describe("seedFingerprints", () => {
  it("joins the recipients and the phone key without repeats or empties", () => {
    expect(
      seedFingerprints(["aa11", null, undefined, "BB22", "AA11"], "cc33"),
    ).toEqual(["AA11", "BB22", "CC33"]);
  });

  it("works without a phone key", () => {
    expect(seedFingerprints(["aa11"], null)).toEqual(["AA11"]);
  });
});

describe("parseTrustedFile", () => {
  it("normalises what it reads", () => {
    const parsed = parseTrustedFile(
      JSON.stringify({
        fingerprints: ["aa 11", 5, "AA11"],
        firstSeen: { bb22: 100, cc33: "x" },
      }),
    );
    expect(parsed).toEqual({
      fingerprints: ["AA11"],
      firstSeen: { BB22: 100 },
    });
  });

  it("rejects text that is not the expected shape", () => {
    expect(parseTrustedFile("nope")).toBeNull();
    expect(parseTrustedFile("[]")).toBeNull();
    expect(parseTrustedFile('{"fingerprints":"x"}')).toBeNull();
  });
});

describe("untrustedRecipients", () => {
  const recipients = [
    { id: "a", fingerprint: "AA11", isMe: false },
    { id: "b", fingerprint: "bb22", isMe: false },
    { id: "me", fingerprint: "CC33", isMe: true },
    { id: "unknown", fingerprint: undefined, isMe: false },
  ];

  it("lists only keys that are not trusted, not this phone, and known", () => {
    expect(untrustedRecipients(recipients, ["aa11"]).map((r) => r.id)).toEqual([
      "b",
    ]);
  });

  it("lists nothing when every key is trusted", () => {
    expect(untrustedRecipients(recipients, ["AA11", "BB22"])).toEqual([]);
  });
});
