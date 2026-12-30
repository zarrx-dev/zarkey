import { describe, expect, it } from "vitest";
import { describeEntry } from "./entry-path";
import {
  addRecent,
  dropRecent,
  existingRecent,
  renameRecent,
} from "./recent-logic";

describe("addRecent", () => {
  it("puts the newest first without repeats", () => {
    expect(addRecent(["a", "b", "c"], "b")).toEqual(["b", "a", "c"]);
  });

  it("keeps five", () => {
    expect(addRecent(["a", "b", "c", "d", "e"], "f")).toEqual([
      "f",
      "a",
      "b",
      "c",
      "d",
    ]);
  });
});

describe("renameRecent", () => {
  it("carries paths along and keeps their place", () => {
    expect(
      renameRecent(
        ["x/a", "y", "x/b"],
        [
          { from: "x/a", to: "z/a" },
          { from: "x/b", to: "z/b" },
        ],
      ),
    ).toEqual(["z/a", "y", "z/b"]);
  });

  it("applies the moves in order", () => {
    expect(
      renameRecent(
        ["a"],
        [
          { from: "a", to: "b" },
          { from: "b", to: "c" },
        ],
      ),
    ).toEqual(["c"]);
  });

  it("drops a repeat left by a rename", () => {
    expect(renameRecent(["a", "b"], [{ from: "b", to: "a" }])).toEqual(["a"]);
  });
});

describe("dropRecent", () => {
  it("removes the path", () => {
    expect(dropRecent(["a", "b"], "a")).toEqual(["b"]);
  });
});

describe("existingRecent", () => {
  it("leaves out entries that are gone and keeps the order", () => {
    const entries = ["a", "b"].map(describeEntry);
    expect(
      existingRecent(["b", "gone", "a"], entries).map((entry) => entry.path),
    ).toEqual(["b", "a"]);
  });
});
