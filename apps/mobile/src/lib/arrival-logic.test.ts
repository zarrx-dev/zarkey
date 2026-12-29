import { describe, expect, it } from "vitest";
import { isArrival } from "./arrival-logic";
import { describeEntry } from "./entry-path";
import { buildFlat, buildFolder, type ListItem } from "./vault-list";

const entries = [
  "work/google.com/ann",
  "work/google.com/bob",
  "work/router",
].map(describeEntry);

const rows = (items: ListItem[], paths: string[]) =>
  items.filter((item) => isArrival(item, paths)).map((item) => item.key);

describe("isArrival", () => {
  it("matches the moved entry's own row", () => {
    expect(rows(buildFlat(entries), ["work/router"])).toEqual(["work/router"]);
  });

  it("matches the folder that now holds the moved entry", () => {
    expect(
      rows(buildFolder(entries, ["work"]), ["work/google.com/ann"]),
    ).toEqual(["folder:work/google.com"]);
  });

  it("matches entries beneath a moved folder", () => {
    expect(rows(buildFlat(entries), ["work/google.com"])).toEqual([
      "work/google.com/ann",
      "work/google.com/bob",
    ]);
  });

  it("does not match a name that only starts the same", () => {
    expect(rows(buildFlat(entries), ["work/rout"])).toEqual([]);
  });
});
