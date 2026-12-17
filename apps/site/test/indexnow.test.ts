import { describe, expect, it } from "vitest";
import {
  buildSubmission,
  changedUrls,
  urlPathOf,
} from "../scripts/indexnow.ts";

describe("indexnow", () => {
  it("maps built files to URL paths", () => {
    expect(urlPathOf("/d", "/d/index.html")).toBe("/");
    expect(urlPathOf("/d", "/d/docs/index.html")).toBe("/docs");
    expect(urlPathOf("/d", "/d/docs/start/get-started/index.html")).toBe(
      "/docs/start/get-started",
    );
  });

  it("returns only new, changed and removed pages", () => {
    const previous = { "/": "a", "/docs": "b", "/old": "c" };
    const next = { "/": "a", "/docs": "b2", "/new": "d" };
    expect(changedUrls(previous, next, "example.test")).toEqual([
      "https://example.test/docs",
      "https://example.test/new",
      "https://example.test/old",
    ]);
  });

  it("sends nothing when nothing changed", () => {
    expect(changedUrls({ "/": "a" }, { "/": "a" })).toEqual([]);
  });

  it("sends the home page with a trailing slash", () => {
    expect(changedUrls({}, { "/": "a" }, "example.test")).toEqual([
      "https://example.test/",
    ]);
  });

  it("builds the request body with the key file location", () => {
    expect(
      buildSubmission("abc", ["https://example.test/"], "example.test"),
    ).toEqual({
      host: "example.test",
      key: "abc",
      keyLocation: "https://example.test/abc.txt",
      urlList: ["https://example.test/"],
    });
  });
});
