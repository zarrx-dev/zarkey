import { describe, expect, it } from "vitest";
import { errorDetail, keyExpiredText } from "./error-text";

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
