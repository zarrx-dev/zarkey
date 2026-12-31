import { describe, expect, it, vi } from "vitest";
import {
  forgetLastUsed,
  lastUsedFor,
  noteLoginSent,
  recentLoginFor,
  setLastUsed,
} from "./last-used";

const disk = vi.hoisted(() => ({
  files: new Map<string, string>(),
  locked: false,
}));

vi.mock("./paths", () => ({ appPaths: { lastUsed: "/last-used.json" } }));
vi.mock("expo-file-system", () => ({
  File: class {
    constructor(private uri: string) {}
    get exists() {
      return disk.files.has(this.uri);
    }
    textSync() {
      return disk.files.get(this.uri) ?? "";
    }
    create() {}
    writeSync(text: string) {
      disk.files.set(this.uri, text);
    }
    delete() {
      if (disk.locked) throw new Error("locked");
      disk.files.delete(this.uri);
    }
  },
}));

describe("forgetting what was sent where", () => {
  it("removes the file and what is in memory", () => {
    setLastUsed("github.com", "github.com/alex");
    noteLoginSent("r1", "github.com", "github.com/alex");
    forgetLastUsed();
    expect(disk.files.size).toBe(0);
    expect(lastUsedFor("github.com")).toBeNull();
    expect(recentLoginFor("r1", "github.com")).toBeNull();
  });

  it("does not throw when the file cannot be removed", () => {
    setLastUsed("github.com", "github.com/alex");
    disk.locked = true;
    expect(() => forgetLastUsed()).not.toThrow();
  });
});
