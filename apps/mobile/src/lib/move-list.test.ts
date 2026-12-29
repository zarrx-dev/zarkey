import { describe, expect, it } from "vitest";
import { describeEntry } from "./entry-path";
import { moveList } from "./move-list";
import { buildFolder } from "./vault-list";

describe("moveList", () => {
  it("leaves out the folders being moved and closes the card", () => {
    const entries = ["a/x/one", "a/x/two", "b/y/one", "b/y/two", "note"].map(
      describeEntry,
    );
    const items = moveList(buildFolder(entries, []), [
      { kind: "folder", path: "a" },
      { kind: "entry", path: "note" },
    ]);
    expect(items.map((item) => item.key)).toEqual(["folder:b", "note"]);
    expect(
      items.map((item) => item.type !== "header" && [item.index, item.count]),
    ).toEqual([
      [0, 2],
      [1, 2],
    ]);
  });
});
