import { describe, expect, it } from "vitest";
import { isDropMessageType, parseDropMessage } from "./drop-messages.ts";

describe("messages from the dropdown", () => {
  it("are told apart from the card's and the popup's", () => {
    expect(isDropMessageType({ type: "drop:box" })).toBe(true);
    for (const other of [{ type: "card:ready" }, { type: "view" }, null, 3]) {
      expect(isDropMessageType(other)).toBe(false);
    }
  });

  it.each([
    { type: "drop:box" },
    { type: "drop:open", box: "login" },
    { type: "drop:open", box: "code" },
    { type: "drop:open", box: "new-password" },
    { type: "drop:open", box: "login-or-code" },
    { type: "drop:fill", phoneId: "p", want: "login" },
    { type: "drop:fill", phoneId: "p", want: "code" },
    { type: "drop:cancel" },
    { type: "drop:dismiss" },
    { type: "drop:generate" },
    { type: "drop:use", password: "s3cret" },
    { type: "drop:hide" },
  ])("keeps the known fields of %o only", (message) => {
    expect(
      parseDropMessage({
        ...message,
        tabId: 9,
        origin: "https://evil.example",
      }),
    ).toEqual(message);
  });

  it.each([
    null,
    { type: "drop:other" },
    { type: "drop:open" },
    { type: "drop:open", box: "card" },
    { type: "drop:fill", phoneId: "p" },
    { type: "drop:fill", phoneId: "p", want: "save" },
    { type: "drop:fill", want: "login" },
    { type: "drop:fill", phoneId: 4, want: "login" },
    { type: "drop:fill", phoneId: "p".repeat(4097), want: "login" },
    { type: "drop:use" },
    { type: "drop:use", password: "" },
    { type: "drop:use", password: "x".repeat(4097) },
  ])("refuses %o", (message) => {
    expect(parseDropMessage(message)).toBeNull();
  });
});
