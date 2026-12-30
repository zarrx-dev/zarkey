import { describe, expect, it } from "vitest";
import { describeEntry } from "./entry-path";
import type { ListItem } from "./vault-list";
import { searchItems, searchVault } from "./vault-search";

const entries = [
  "Work/Clients/Acme/aws.amazon.com/root@acme.test",
  "Work/Clients/Acme/aws.amazon.com/dev@acme.test",
  "Home/Router/admin",
  "com.example.app/one@mail.test",
].map(describeEntry);

const keys = (items: ListItem[]) => items.map((item) => item.key);

function search(query: string, base = "", localFolders: string[] = []) {
  return searchVault({ entries, localFolders, query, base });
}

describe("searchVault", () => {
  it("gives nothing for an empty query", () => {
    expect(search("  ")).toEqual({ here: [], elsewhere: [], count: 0 });
  });

  it("needs every word, in any order and case", () => {
    expect(keys(search("ROOT acme").here)).toEqual([
      "Work/Clients/Acme/aws.amazon.com/root@acme.test",
    ]);
    expect(search("root nothing").count).toBe(0);
  });

  it("finds folders by their own name, first", () => {
    const { here } = search("work acme");
    // Entries keep the order they were given in.
    expect(keys(here)).toEqual([
      "folder:Work/Clients/Acme",
      "Work/Clients/Acme/aws.amazon.com/root@acme.test",
      "Work/Clients/Acme/aws.amazon.com/dev@acme.test",
    ]);
    expect(here[0]).toMatchObject({
      where: "Work/Clients",
      entries: 2,
      index: 0,
      count: 3,
    });
  });

  it("skips a directory that shows as its only entry", () => {
    expect(keys(search("router").here)).toEqual(["Home/Router/admin"]);
    expect(keys(search("router", "", ["Home/Router/Old"]).here)).toEqual([
      "folder:Home/Router",
      "Home/Router/admin",
    ]);
  });

  it("finds empty folders", () => {
    expect(search("archive", "", ["Archive"]).here).toMatchObject([
      { type: "folder", path: "Archive", where: "", entries: 0 },
    ]);
  });

  it("matches the app name", () => {
    // One word from the app name, the other from the path.
    const result = searchVault({
      entries,
      query: "shop one",
      base: "",
      labelOf: (path) => (path.startsWith("com.") ? "Shop" : null),
    });
    expect(keys(result.here)).toEqual(["com.example.app/one@mail.test"]);
  });

  it("splits results at the open folder", () => {
    const result = search("a", "Work/Clients/Acme");
    expect(keys(result.here)).toContain(
      "folder:Work/Clients/Acme/aws.amazon.com",
    );
    expect(keys(result.here)).not.toContain("folder:Work/Clients/Acme");
    expect(keys(result.elsewhere)).not.toContain("folder:Work/Clients/Acme");
    expect(keys(result.elsewhere)).toContain("Home/Router/admin");
    expect(result.here[0]).toMatchObject({
      index: 0,
      count: result.here.length,
    });
    expect(result.elsewhere[0]).toMatchObject({
      index: 0,
      count: result.elsewhere.length,
    });
    expect(result.count).toBe(result.here.length + result.elsewhere.length);
  });
});

describe("searchItems", () => {
  const labels = (query: string, base = "") =>
    searchItems(search(query, base), base).flatMap((item) =>
      item.type === "header" ? [item.text] : [],
    );

  it("counts the results at the top level", () => {
    expect(labels("router")).toEqual(["1 result"]);
    expect(labels("root@acme")).toEqual(["1 result"]);
    expect(labels("aws acme")).toEqual(["3 results"]);
  });

  it("labels the two parts inside a folder", () => {
    expect(labels("a", "Home")).toEqual(["In Home", "Elsewhere"]);
    expect(labels("router", "Home")).toEqual(["In Home"]);
    expect(labels("router", "Work/Clients")).toEqual([
      "Nothing in Clients, elsewhere",
    ]);
  });

  it("is empty when nothing matches", () => {
    expect(searchItems(search("zzz"), "")).toEqual([]);
  });
});
