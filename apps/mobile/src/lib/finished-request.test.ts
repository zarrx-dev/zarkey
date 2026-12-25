import { describe, expect, it } from "vitest";
import { markRequestFinished, requestFinished } from "./finished-request";

describe("markRequestFinished", () => {
  it("holds until undone", () => {
    expect(requestFinished()).toBe(false);
    const undo = markRequestFinished("a");
    expect(requestFinished()).toBe(true);
    undo();
    expect(requestFinished()).toBe(false);
  });

  it("is not cleared by an older request", () => {
    const undoOld = markRequestFinished("a");
    const undoNew = markRequestFinished("b");
    undoOld();
    expect(requestFinished()).toBe(true);
    undoNew();
    expect(requestFinished()).toBe(false);
  });
});
