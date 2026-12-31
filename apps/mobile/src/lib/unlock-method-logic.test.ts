import { describe, expect, it } from "vitest";
import { unlockTexts } from "./unlock-method-logic";

describe("unlock method texts", () => {
  it("says fingerprint where one can be used", () => {
    expect(unlockTexts("fingerprint")).toEqual({
      remember: "Remember with fingerprint",
      unlock: "Unlock with fingerprint",
      icon: "finger",
    });
  });

  it("says screen lock where that is what opens it", () => {
    expect(unlockTexts("screen-lock")).toEqual({
      remember: "Remember with screen lock",
      unlock: "Unlock with screen lock",
      icon: "lock",
    });
  });

  it("keeps the fingerprint texts where neither can be used", () => {
    expect(unlockTexts("none")).toEqual(unlockTexts("fingerprint"));
  });
});
