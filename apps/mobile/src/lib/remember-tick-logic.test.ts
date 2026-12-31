import { describe, expect, it } from "vitest";
import { showsRememberTick } from "./remember-tick-logic";

const fresh = {
  method: "fingerprint" as const,
  allowed: true,
  remembered: false,
  passphraseRequired: false,
};

describe("remember tick box", () => {
  it("shows while the passphrase is not remembered", () => {
    expect(showsRememberTick(fresh)).toBe(true);
  });

  it("follows what the phone can use", () => {
    expect(showsRememberTick({ ...fresh, method: "screen-lock" })).toBe(true);
    expect(showsRememberTick({ ...fresh, method: "none" })).toBe(false);
  });

  it("is hidden once remembered, and until that is known", () => {
    expect(showsRememberTick({ ...fresh, remembered: true })).toBe(false);
    expect(showsRememberTick({ ...fresh, remembered: null })).toBe(false);
  });

  it("is hidden where the passphrase is remembered without asking", () => {
    expect(showsRememberTick({ ...fresh, passphraseRequired: true })).toBe(
      false,
    );
    expect(showsRememberTick({ ...fresh, allowed: false })).toBe(false);
  });
});
