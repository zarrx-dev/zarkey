import { describe, expect, it } from "vitest";
import {
  holdsEntry,
  removeFolder,
  renameFolders,
  revertFolders,
  sameFolders,
  tidyFolders,
} from "./local-folders-logic";

describe("holdsEntry", () => {
  it("looks only beneath the folder", () => {
    expect(holdsEntry(["work/old/a"], "Work")).toBe(true);
    expect(holdsEntry(["Work", "Workshop/a"], "Work")).toBe(false);
  });
});

describe("sameFolders", () => {
  it("compares order and spelling", () => {
    expect(sameFolders(["a", "b"], ["a", "b"])).toBe(true);
    expect(sameFolders(["a"], ["A"])).toBe(false);
    expect(sameFolders(["a"], ["a", "b"])).toBe(false);
  });
});

describe("revertFolders", () => {
  it("takes back the change and keeps later folders", () => {
    expect(
      revertFolders(
        ["Home/Old", "New", "Work"],
        ["Work/Old"],
        ["Home/Old", "Work"],
      ),
    ).toEqual(["New", "Work/Old"]);
  });

  it("takes back a change of case", () => {
    expect(revertFolders(["Acme"], ["acme"], ["Acme"])).toEqual(["acme"]);
  });
});

describe("tidyFolders", () => {
  it("drops repeats, filled folders and plain parents, sorted", () => {
    expect(
      tidyFolders(
        ["Zoo", "Home", "home", "Work", "Work/Old", "Bank/Cards"],
        ["bank/cards/visa/one"],
      ),
    ).toEqual(["Home", "Work/Old", "Zoo"]);
  });
});

describe("renameFolders", () => {
  it("rewrites the folder and what is beneath it", () => {
    expect(
      renameFolders(["Work", "work/Old", "Workshop"], "Work", "Job"),
    ).toEqual(["Job", "Job/Old", "Workshop"]);
  });
});

describe("removeFolder", () => {
  it("keeps the parent that would vanish", () => {
    expect(removeFolder(["Work/A/B", "Work/A/B/C"], "Work/A/B")).toEqual([
      "Work/A",
    ]);
  });

  it("adds nothing when the parent is still listed", () => {
    expect(removeFolder(["Work/A/B", "Work/A/C"], "Work/A/B")).toEqual([
      "Work/A/C",
    ]);
  });

  it("never adds the top", () => {
    expect(removeFolder(["Work", "Work/A"], "Work")).toEqual([]);
  });

  it("leaves the list alone for an unlisted folder", () => {
    expect(removeFolder(["Home"], "Work/A")).toEqual(["Home"]);
  });
});
