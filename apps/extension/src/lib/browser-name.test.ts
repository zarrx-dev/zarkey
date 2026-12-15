import { describe, expect, it } from "vitest";
import { browserNameFrom, clientInfoFrom } from "./browser-name.ts";

const chromium = { brand: "Chromium", version: "158" };
const noise = { brand: "Not.A/Brand", version: "99" };

describe("browserNameFrom", () => {
  it("names Brave with its platform", () => {
    expect(
      browserNameFrom(
        [noise, chromium, { brand: "Brave", version: "158" }],
        "Linux",
      ),
    ).toBe("Brave on Linux");
    expect(
      browserNameFrom(
        [chromium, { brand: "Brave", version: "158" }],
        "Windows",
      ),
    ).toBe("Brave on Windows");
  });

  it("falls back to Chromium", () => {
    expect(browserNameFrom([noise, chromium], "macOS")).toBe(
      "Chromium on macOS",
    );
    expect(browserNameFrom(undefined, undefined)).toBe("Chromium");
    expect(browserNameFrom([chromium], "Plan 9")).toBe("Chromium");
  });
});

describe("clientInfoFrom", () => {
  it("reads Brave from the brands", () => {
    expect(
      clientInfoFrom(
        [noise, chromium, { brand: "Brave", version: "1.86.142" }],
        undefined,
        "0.1.113",
      ),
    ).toEqual({
      browser: "Brave",
      browserVersion: "1.86",
      extensionVersion: "0.1.113",
    });
  });

  it("drops the Chromium number Brave reports as its brand version", () => {
    expect(
      clientInfoFrom(
        [noise, chromium, { brand: "Brave", version: "143" }],
        undefined,
        "0.1.113",
      ),
    ).toEqual({ browser: "Brave", extensionVersion: "0.1.113" });
  });

  it("shortens Chrome and Edge and keeps a bare major", () => {
    expect(
      clientInfoFrom(
        [noise, chromium, { brand: "Google Chrome", version: "158" }],
        undefined,
        undefined,
      ),
    ).toEqual({ browser: "Chrome", browserVersion: "158" });
    expect(
      clientInfoFrom(
        [{ brand: "Microsoft Edge", version: "157.0.1.2" }],
        undefined,
        undefined,
      ),
    ).toEqual({ browser: "Edge", browserVersion: "157.0" });
  });

  it("falls back to Chromium in the brands", () => {
    expect(clientInfoFrom([noise, chromium], undefined, undefined)).toEqual({
      browser: "Chromium",
      browserVersion: "158",
    });
  });

  it("falls back to the user-agent string", () => {
    expect(
      clientInfoFrom(
        undefined,
        "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.7000.1 Safari/537.36 Edg/157.0.2.3",
        "0.1.0",
      ),
    ).toEqual({
      browser: "Edge",
      browserVersion: "157.0",
      extensionVersion: "0.1.0",
    });
    expect(
      clientInfoFrom(
        undefined,
        "Mozilla/5.0 (X11; Linux x86_64) Chrome/158.0.7000.1 Safari/537.36",
        undefined,
      ),
    ).toEqual({ browser: "Chrome", browserVersion: "158.0" });
  });

  it("omits what is unknown", () => {
    expect(clientInfoFrom(undefined, undefined, undefined)).toEqual({});
    expect(clientInfoFrom([], "curl/8", "  ")).toEqual({});
  });
});
