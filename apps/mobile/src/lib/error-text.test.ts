import { describe, expect, it } from "vitest";
import {
  errorDetail,
  isUnusableKey,
  keyExpiredText,
  keyRevokedText,
  unusableKeyText,
} from "./error-text";

describe("errorDetail", () => {
  it("takes everything after the first colon and space", () => {
    expect(errorDetail("recipient not found: a: b")).toBe("a: b");
    expect(errorDetail("no detail")).toBe("");
  });
});

describe("keyExpiredText", () => {
  it("names whose key expired", () => {
    expect(keyExpiredText("the key has expired: Alex <alex@mail.test>")).toBe(
      "The key of Alex <alex@mail.test> has expired.",
    );
    expect(keyExpiredText("the key has expired: Work: Alex")).toBe(
      "The key of Work: Alex has expired.",
    );
  });

  it("still says so without a name", () => {
    expect(keyExpiredText("the key has expired: ")).toBe("A key has expired.");
    expect(keyExpiredText("the key has expired")).toBe("A key has expired.");
  });
});

describe("keyRevokedText", () => {
  it("names whose key was revoked", () => {
    expect(
      keyRevokedText("the key has been revoked: Alex <alex@mail.test>"),
    ).toBe("The key of Alex <alex@mail.test> has been revoked.");
  });

  it("still says so without a name", () => {
    expect(keyRevokedText("the key has been revoked")).toBe(
      "A key has been revoked.",
    );
  });
});

describe("unusable recipient keys", () => {
  it("covers expired and revoked keys", () => {
    expect(unusableKeyText("key-expired", "the key has expired: Alex")).toBe(
      "The key of Alex has expired.",
    );
    expect(
      unusableKeyText("key-revoked", "the key has been revoked: Alex"),
    ).toBe("The key of Alex has been revoked.");
    expect(isUnusableKey("key-expired")).toBe(true);
    expect(isUnusableKey("key-revoked")).toBe(true);
  });

  it("leaves other errors alone", () => {
    expect(unusableKeyText("git", "git error: no")).toBeUndefined();
    expect(isUnusableKey("wrong-passphrase")).toBe(false);
  });
});
