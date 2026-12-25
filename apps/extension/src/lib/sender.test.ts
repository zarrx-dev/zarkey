import { describe, expect, it, vi } from "vitest";
import { isFromOwnPage } from "./sender.ts";

function stub(base: string): void {
  vi.stubGlobal("chrome", {
    runtime: { id: "me", getURL: (path: string) => `${base}${path}` },
  });
}

describe("isFromOwnPage", () => {
  it.each(["chrome-extension://me/", "moz-extension://1234-uuid/"])(
    "accepts our own pages at %s, also opened in a tab",
    (base) => {
      stub(base);
      expect(isFromOwnPage({ id: "me", url: `${base}popup.html` })).toBe(true);
      expect(isFromOwnPage({ id: "me", origin: base.slice(0, -1) })).toBe(true);
    },
  );

  it("refuses a content script, another extension and an unknown sender", () => {
    stub("chrome-extension://me/");
    const own = "chrome-extension://me/popup.html";
    expect(isFromOwnPage({ id: "me", url: "https://evil.test/" })).toBe(false);
    expect(isFromOwnPage({ id: "me", origin: "https://evil.test" })).toBe(
      false,
    );
    expect(
      isFromOwnPage({
        id: "me",
        url: `https://evil.test/?${own}`,
        origin: own,
      }),
    ).toBe(false);
    expect(isFromOwnPage({ id: "other", url: own })).toBe(false);
    expect(isFromOwnPage({ id: "me" })).toBe(false);
  });
});
