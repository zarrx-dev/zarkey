import { describe, expect, it } from "vitest";
import { folderNameError } from "./folder-name";
import {
  type MoveItem,
  moveMessage,
  planMove,
  planRename,
  planUndo,
} from "./move-plan";
import { recipientCheck, type SameRecipients } from "./recipients";

const entry = (path: string): MoveItem => ({ kind: "entry", path });
const folder = (path: string): MoveItem => ({ kind: "folder", path });

const UNREADABLE = Symbol("unreadable");
type Files = Record<string, string | typeof UNREADABLE>;

/** A check over these .gpg-id files, by folder; "" is the top. */
function check(files: Files, reads: string[] = []): SameRecipients {
  return recipientCheck((name) => {
    reads.push(name);
    const text = files[name];
    if (text === UNREADABLE) throw new Error("unreadable");
    return text ?? null;
  });
}

const ROOT = "me@acme.test\n";
const TEAM = "me@acme.test\nteam@acme.test\n";

describe("recipientCheck", () => {
  it("applies the nearest .gpg-id at or above the entry", () => {
    const same = check({ "": ROOT, Team: TEAM });
    expect(same("a/x", "b/x")).toBe(true);
    expect(same("Team/x", "Team/deep/er/x")).toBe(true);
    expect(same("Team/x", "x")).toBe(false);
    expect(same("a/x", "Team/x")).toBe(false);
  });

  it("compares the lines as a set, without comments and spaces", () => {
    const same = check({
      "": ROOT,
      A: "# ours\r\nteam@acme.test\r\n\r\n  me@acme.test  \r\n",
      B: `${TEAM}me@acme.test\n  # more\n`,
      C: "me@acme.test\nother@acme.test\n",
    });
    expect(same("A/x", "B/x")).toBe(true);
    expect(same("A/x", "C/x")).toBe(false);
    expect(same("A/x", "x")).toBe(false);
  });

  it("treats paths as case sensitive", () => {
    const same = check({ "": ROOT, Team: TEAM });
    expect(same("Team/x", "team/x")).toBe(false);
  });

  it("fails closed on a file that cannot be read or lists nothing", () => {
    for (const broken of [UNREADABLE, "", "# nobody\n\n"] as const) {
      const same = check({ "": ROOT, A: broken, B: broken });
      expect(same("A/x", "A/sub/x")).toBe(true);
      expect(same("A/x", "B/x")).toBe(false);
      expect(same("A/x", "x")).toBe(false);
      expect(same("x", "A/x")).toBe(false);
    }
  });

  it("changes nothing in a store without any .gpg-id", () => {
    expect(check({})("a/x", "b/x")).toBe(true);
    expect(check({ A: ROOT })("a/x", "A/x")).toBe(false);
  });

  it("reads each folder once", () => {
    const reads: string[] = [];
    const same = check({ "": ROOT }, reads);
    same("a/one", "b/one");
    same("a/two", "b/two");
    expect(reads.sort()).toEqual(["", "a", "b"]);
  });
});

describe("planMove with recipients", () => {
  function plan(
    items: MoveItem[],
    target: string,
    existing: string[],
    files: Files,
  ) {
    return planMove(items, target, existing, {
      sameRecipients: check({ "": ROOT, ...files }),
    });
  }

  it("keeps an entry in a folder with its own .gpg-id", () => {
    const result = plan([entry("Team/x")], "Home", ["Team/x", "Team/y"], {
      Team: TEAM,
    });
    expect(result.items).toEqual([]);
    expect(result.skipped).toMatchObject([{ reason: "recipients" }]);
  });

  it("keeps other entries out of it", () => {
    const result = plan([entry("a/x"), entry("a/y")], "Team", ["a/x", "a/y"], {
      Team: TEAM,
    });
    expect(result.items).toEqual([]);
    expect(result.skipped.map((item) => item.reason)).toEqual([
      "recipients",
      "recipients",
    ]);
  });

  it("skips a parent whole when a subfolder has its own keys", () => {
    const paths = ["Work/a", "Work/Team/b", "other"];
    const result = plan([folder("Work"), entry("other")], "Home", paths, {
      "Work/Team": TEAM,
    });
    expect(result.items.map((item) => item.item.path)).toEqual(["other"]);
    expect(result.skipped).toMatchObject([
      { item: folder("Work"), reason: "recipients" },
    ]);
  });

  it("moves between folders with the same keys", () => {
    const result = plan([entry("A/x")], "B", ["A/x", "A/y"], {
      A: TEAM,
      B: "team@acme.test\n# us\nme@acme.test\n",
    });
    expect(result.skipped).toEqual([]);
    expect(result.items).toHaveLength(1);
  });

  it("moves inside one governed folder, unreadable included", () => {
    for (const keys of [TEAM, UNREADABLE] as const) {
      const result = plan([entry("Team/a/x")], "Team/b", ["Team/a/x"], {
        Team: keys,
      });
      expect(result.skipped).toEqual([]);
    }
  });

  it("refuses to leave an unreadable file behind", () => {
    const result = plan([entry("A/x")], "B", ["A/x", "A/y"], {
      A: UNREADABLE,
    });
    expect(result.skipped).toMatchObject([{ reason: "recipients" }]);
  });
});

describe("planRename with recipients", () => {
  const paths = ["Team/a", "Team/sub/b"];
  const rename = (files: Files) =>
    planRename("Team", "Crew", paths, [], check({ "": ROOT, ...files }));

  it("refuses a folder with its own keys, or with such a subfolder", () => {
    const refused = { ok: false, reason: "recipients" };
    expect(rename({ Team: TEAM })).toEqual(refused);
    expect(rename({ "Team/sub": TEAM })).toEqual(refused);
  });

  it("allows one whose keys do not change", () => {
    expect(rename({})).toMatchObject({ ok: true });
    expect(rename({ Team: ROOT })).toMatchObject({ ok: true });
  });

  it("says why under the name field", () => {
    expect(folderNameError("recipients")).toBe("This folder has its own keys");
  });
});

describe("planUndo with recipients", () => {
  const moves = [
    { from: "a/one", to: "b/one" },
    { from: "a/two", to: "c/two" },
  ];

  it("leaves out what would get other keys", () => {
    const same = check({ "": ROOT, c: TEAM });
    expect(planUndo(moves, ["b/one", "c/two"], same)).toEqual({
      moves: [{ from: "b/one", to: "a/one" }],
      skipped: 1,
    });
  });
});

describe("moveMessage with recipients", () => {
  it("says why nothing moved", () => {
    const text = "Not moved. That folder uses different keys.";
    expect(moveMessage(0, "Team", 1, null, 1)).toBe(text);
    expect(moveMessage(0, "Team", 3, null, 3)).toBe(text);
  });

  it("says why the one item was skipped", () => {
    expect(moveMessage(2, "Team", 1, null, 1)).toBe(
      "Moved 2. 1 skipped: that folder uses different keys.",
    );
  });

  it("counts mixed skips", () => {
    expect(moveMessage(1, "Team", 2, "Team/x", 1)).toBe("Moved 1. 2 skipped.");
    expect(moveMessage(0, "Team", 2, "Team/x", 1)).toBe("Moved 0. 2 skipped.");
  });
});
