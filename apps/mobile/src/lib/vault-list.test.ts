import { describe, expect, it } from "vitest";
import { describeEntry } from "./entry-path";
import { buildFlat, buildFolder, entryCount, folderList } from "./vault-list";

const entries = (...paths: string[]) => paths.map(describeEntry);

/** Folder rows as "name (count)", entry rows as "title | sub". */
function rows(paths: string[], base: string[], local?: string[]): string[] {
  return buildFolder(entries(...paths), base, local).map((item) => {
    if (item.type === "folder") return `${item.name} (${item.entries})`;
    if (item.type === "entry") return `${item.title} | ${item.sub}`;
    return item.text;
  });
}

describe("rows inside a folder", () => {
  it("shows the name as title when the folder is the site", () => {
    expect(
      rows(
        ["Work/google.com/one@mail.test", "Work/google.com/two@mail.test"],
        ["Work", "google.com"],
      ),
    ).toEqual(["one@mail.test | google.com", "two@mail.test | google.com"]);
  });

  it("adds the folders between the site and the entry to the sub", () => {
    expect(rows(["google.com/old/one@mail.test"], ["google.com"])).toEqual([
      "one@mail.test | google.com, old",
    ]);
  });

  it("keeps the site on top when it is below the folder", () => {
    expect(rows(["Work/google.com/one@mail.test"], ["Work"])).toEqual([
      "google.com | one@mail.test",
    ]);
  });

  it("leaves the flat list as it was", () => {
    const [row] = buildFlat(entries("google.com/one@mail.test"));
    expect(row).toMatchObject({
      title: "google.com",
      sub: "one@mail.test",
    });
  });
});

describe("local folders", () => {
  it("makes a row for an empty folder", () => {
    expect(rows(["Work/a", "Work/b"], [], ["Archive"])).toEqual([
      "Archive (0)",
      "Work (2)",
    ]);
  });

  it("makes a folder of a directory with one entry", () => {
    expect(rows(["Router/admin"], [])).toEqual(["Router | admin"]);
    expect(rows(["Router/admin"], [], ["Router/Old"])).toEqual(["Router (1)"]);
    expect(rows(["Router/admin"], ["Router"], ["Router/Old"])).toEqual([
      "Old (0)",
      "admin | ",
    ]);
  });

  it("takes the spelling the entries use", () => {
    const paths = ["Work/a", "Work/b"];
    expect(rows(paths, [], ["work/Archive"])).toEqual(["Work (2)"]);
    expect(rows(paths, ["Work"], ["work/Archive"])).toEqual([
      "Archive (0)",
      "a | ",
      "b | ",
    ]);
    expect(folderList(entries(...paths), ["work/Archive"])).toEqual([
      { path: "Work", entries: 2 },
      { path: "Work/Archive", entries: 0 },
    ]);
  });

  it("lists local folders with their parents", () => {
    expect(folderList(entries("work/aws/prod"), ["Home/Old"])).toEqual([
      { path: "Home", entries: 0 },
      { path: "Home/Old", entries: 0 },
      { path: "work", entries: 1 },
      { path: "work/aws", entries: 1 },
    ]);
  });

  it("names a count of nothing", () => {
    expect(entryCount(0)).toBe("Empty");
    expect(entryCount(1)).toBe("1 entry");
    expect(entryCount(3)).toBe("3 entries");
  });
});
