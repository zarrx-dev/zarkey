import { describe, expect, it } from "vitest";
import { appRowText } from "./app-row";
import { describeEntry } from "./entry-path";
import { buildFolder, type EntryItem } from "./vault-list";

const app = { title: "Example", sub: "alex, work/com.example.app" };

function row(path: string, base: string) {
  const entry = describeEntry(path);
  const items = buildFolder([entry], base.split("/").filter(Boolean));
  const item = items.find((i) => i.type === "entry") as EntryItem;
  return appRowText(item, base, entry, app);
}

describe("appRowText", () => {
  it("puts the entry name on top inside the app's own folder", () => {
    expect(row("work/com.example.app/alex", "work/com.example.app")).toEqual({
      title: "alex",
      sub: "Example",
    });
  });

  it("keeps the folders below the app", () => {
    expect(
      row("work/com.example.app/team/alex", "work/com.example.app"),
    ).toEqual({ title: "alex", sub: "Example, team" });
  });

  it("puts the app name on top elsewhere, without the open folder", () => {
    const entry = describeEntry("work/com.example.app/alex");
    expect(appRowText(entry, "work", entry, app)).toEqual({
      title: "Example",
      sub: "alex, com.example.app",
    });
  });

  it("leaves other rows as they are", () => {
    const entry = describeEntry("work/github.com/alex");
    expect(appRowText(entry, "work", entry, null)).toBe(entry);
  });
});
