import { describe, expect, it } from "vitest";
import {
  checkFolderName,
  emptiedFolders,
  foldersAfterMove,
  type MoveItem,
  planMove,
  planRename,
  planUndo,
  undoMoves,
} from "./move-plan";

const entry = (path: string): MoveItem => ({ kind: "entry", path });
const folder = (path: string): MoveItem => ({ kind: "folder", path });

function targets(
  items: MoveItem[],
  target: string,
  existing: string[],
  base?: string,
): string[] {
  return planMove(items, target, existing, { base }).items.flatMap((item) =>
    item.moves.map((move) => move.to),
  );
}

describe("planMove", () => {
  const google = "Family/Parents/google.com/parent.one@mail.test";

  it("brings a site folder along", () => {
    expect(targets([entry(google)], "Personal", [google])).toEqual([
      "Personal/google.com/parent.one@mail.test",
    ]);
    const aws = ["aws.amazon.com/root@acme.test", "aws.amazon.com/dev"];
    expect(targets([entry("aws.amazon.com/dev")], "Work", aws)).toEqual([
      "Work/aws.amazon.com/dev",
    ]);
  });

  it("brings the folder of a lone entry unless it is the open one", () => {
    const paths = ["Router/admin"];
    expect(targets([entry("Router/admin")], "Family", paths)).toEqual([
      "Family/Router/admin",
    ]);
    expect(targets([entry("Router/admin")], "Family", paths, "Router")).toEqual(
      ["Family/admin"],
    );
  });

  it("moves only the name out of a folder with several entries", () => {
    expect(
      targets([entry("Router/admin")], "Family", [
        "Router/admin",
        "Router/guest",
      ]),
    ).toEqual(["Family/admin"]);
  });

  it("does not repeat a folder the target already ends with", () => {
    expect(targets([entry(google)], "Personal/Google.com", [google])).toEqual([
      "Personal/Google.com/parent.one@mail.test",
    ]);
  });

  it("leaves a parent that the target already holds", () => {
    expect(
      targets([entry("google.com/a")], "google.com/old", ["google.com/a"]),
    ).toEqual(["google.com/old/a"]);
    expect(targets([entry(google)], "google.com/Home", [google])).toEqual([
      "google.com/Home/parent.one@mail.test",
    ]);
    const paths = ["Router/admin"];
    expect(targets([entry("Router/admin")], "router/old", paths)).toEqual([
      "router/old/admin",
    ]);
    expect(targets([entry("Router/admin")], "Home/Router", paths)).toEqual([
      "Home/Router/admin",
    ]);
  });

  it("moves empty folders", () => {
    const localFolders = ["Old", "Work/Archive/2020", "Work/New"];
    const plan = planMove(
      [folder("Old"), folder("Work/Archive")],
      "Home",
      ["Work/a"],
      { localFolders },
    );
    expect(plan.skipped).toEqual([]);
    expect(plan.items).toEqual([
      {
        item: folder("Old"),
        moves: [],
        folder: { from: "Old", to: "Home/Old" },
      },
      {
        item: folder("Work/Archive"),
        moves: [],
        folder: { from: "Work/Archive", to: "Home/Archive" },
      },
    ]);
    expect(foldersAfterMove(localFolders, plan.items, ["Work/a"])).toEqual([
      "Home/Old",
      "Home/Archive/2020",
      "Work/New",
    ]);
  });

  it("skips an empty folder that would not move or would merge", () => {
    const reason = (
      path: string,
      target: string,
      existing: string[],
      localFolders: string[],
    ) =>
      planMove([folder(path)], target, existing, { localFolders }).skipped[0]
        ?.reason;
    expect(reason("Work/Old", "Work", [], ["Work/Old"])).toBe("same");
    expect(reason("Old", "Old/sub", [], ["Old/sub"])).toBe("inside");
    expect(reason("Old", "Home", ["home/old/a"], ["Old"])).toBe("exists");
    expect(reason("Old", "Home", [], ["Old", "Home/old/x"])).toBe("exists");
    const two = planMove([folder("a/Old"), folder("b/Old")], "c", [], {
      localFolders: ["a/Old", "b/Old"],
    });
    expect(two.items).toHaveLength(1);
    expect(two.skipped).toMatchObject([{ reason: "exists" }]);
  });

  it("merges a folder with entries, empty subfolders included", () => {
    const plan = planMove([folder("a/x")], "b", ["a/x/one", "b/x/two"], {
      localFolders: ["a/x/empty"],
    });
    expect(plan.items[0]).toMatchObject({
      moves: [{ from: "a/x/one", to: "b/x/one" }],
      folder: { from: "a/x", to: "b/x" },
    });
    expect(
      foldersAfterMove(["a/x/empty"], plan.items, ["a/x/one", "b/x/two"]),
    ).toEqual(["b/x/empty", "a"]);
  });

  it("moves folders whole", () => {
    expect(
      targets([folder("homelab")], "work", ["homelab/nas/a", "homelab/b"]),
    ).toEqual(["work/homelab/nas/a", "work/homelab/b"]);
  });

  it("reports the real path of a skipped entry", () => {
    const paths = ["google.com/a", "Work/google.com/a"];
    expect(
      planMove([entry("google.com/a")], "Work", paths).skipped,
    ).toMatchObject([{ target: "Work/google.com/a", reason: "exists" }]);
    expect(
      planMove([entry("Work/google.com/a")], "Work", paths).skipped,
    ).toMatchObject([{ target: "Work/google.com/a", reason: "same" }]);
    expect(
      planMove([folder("Work")], "Work/google.com", paths).skipped,
    ).toMatchObject([{ reason: "inside" }]);
  });
});

describe("emptiedFolders", () => {
  function emptied(
    items: MoveItem[],
    target: string,
    existing: string[],
    base?: string,
  ): string[] {
    const plan = planMove(items, target, existing, { base });
    return emptiedFolders(plan.items, existing);
  }

  it("reports a folder left for one of the same name", () => {
    const paths = ["Work/Clients/a", "Work/Clients/b"];
    expect(
      emptied(paths.map(entry), "Personal/Clients", [...paths, "Work/c"]),
    ).toEqual(["Work/Clients"]);
  });

  it("never keeps a site folder", () => {
    const paths = ["Work/google.com/a"];
    expect(
      emptied([entry("Work/google.com/a")], "Home/google.com", paths),
    ).toEqual(["Work"]);
    expect(
      emptied([folder("Work/google.com/old")], "Home", [
        "Work/google.com/old/a",
      ]),
    ).toEqual(["Work"]);
  });

  it("does not report a folder that was moved away", () => {
    const paths = ["Work/Acme/a"];
    expect(
      emptied([folder("Work/Acme"), entry("Work/Acme/a")], "Home", paths),
    ).not.toContain("Work/Acme");
  });

  it("looks past a folder that came along", () => {
    const paths = ["Work/google.com/a", "Home/b"];
    expect(emptied([entry("Work/google.com/a")], "Home", paths)).toEqual([
      "Work",
    ]);
    expect(emptied([entry("Router/admin")], "Home", ["Router/admin"])).toEqual(
      [],
    );
  });

  it("reports the folder an entry moved out of by itself", () => {
    expect(
      emptied([entry("Router/admin")], "Family", ["Router/admin"], "Router"),
    ).toEqual(["Router"]);
  });

  it("reports the parent of a moved folder, not the folder", () => {
    const paths = ["Work/Acme/a", "Work/Acme/sub/b"];
    expect(emptied([folder("Work/Acme")], "Personal", paths)).toEqual(["Work"]);
    expect(
      emptied([folder("Work/Acme")], "Personal", [...paths, "Work/c"]),
    ).toEqual([]);
  });

  it("gives only the deepest of nested empty folders, once", () => {
    const paths = ["Work/Old/a", "Work/Old/b", "Work/c"];
    expect(
      emptied(
        [entry("Work/Old/a"), entry("Work/Old/b"), entry("Work/c")],
        "Home",
        paths,
      ),
    ).toEqual(["Work/Old"]);
  });
});

describe("planRename", () => {
  const paths = ["Work/acme/a", "Work/acme/sub/b", "Work/other/c", "Work/file"];

  it("moves everything beneath", () => {
    expect(planRename("Work/acme", " Initech ", paths)).toEqual({
      ok: true,
      target: "Work/Initech",
      moves: [
        { from: "Work/acme/a", to: "Work/Initech/a" },
        { from: "Work/acme/sub/b", to: "Work/Initech/sub/b" },
      ],
    });
  });

  it("allows a change of case", () => {
    expect(planRename("Work/acme", "Acme", paths)).toMatchObject({
      ok: true,
      target: "Work/Acme",
    });
    expect(planRename("Work/acme", "Acme", [...paths, "Work/Acme/d"])).toEqual({
      ok: false,
      reason: "exists",
    });
  });

  it("refuses bad names", () => {
    const reason = (name: string) => {
      const plan = planRename("Work/acme", name, paths, ["Work/Empty"]);
      return plan.ok ? null : plan.reason;
    };
    expect(reason("  ")).toBe("empty");
    expect(reason("a/b")).toBe("slash");
    expect(reason("a\\b")).toBe("slash");
    expect(reason(".")).toBe("invalid");
    expect(reason("..")).toBe("invalid");
    expect(reason(".git")).toBe("invalid");
    expect(reason("acme")).toBe("same");
    expect(reason("OTHER")).toBe("exists");
    expect(reason("File")).toBe("exists");
    expect(reason("empty")).toBe("exists");
  });

  it("checks a new folder name the same way", () => {
    expect(checkFolderName("Work", "New", paths)).toBeNull();
    expect(checkFolderName("Work", "Acme", paths)).toBe("exists");
    expect(checkFolderName("", "work", paths)).toBe("exists");
    expect(checkFolderName("Work", "x", paths, ["Work/X/y"])).toBe("exists");
    expect(checkFolderName("Work", ".hidden", paths)).toBe("invalid");
  });
});

describe("undo", () => {
  const moves = [
    { from: "a/one", to: "b/one" },
    { from: "a/two", to: "b/two" },
  ];

  it("reverses the moves, last first", () => {
    expect(undoMoves(moves)).toEqual([
      { from: "b/two", to: "a/two" },
      { from: "b/one", to: "a/one" },
    ]);
  });

  it("leaves out what is gone or taken", () => {
    expect(planUndo(moves, ["b/one", "b/two"])).toEqual({
      moves: undoMoves(moves),
      skipped: 0,
    });
    expect(planUndo(moves, ["b/one"])).toEqual({
      moves: [{ from: "b/one", to: "a/one" }],
      skipped: 1,
    });
    expect(planUndo(moves, ["b/one", "b/two", "A/One"])).toEqual({
      moves: [{ from: "b/two", to: "a/two" }],
      skipped: 1,
    });
  });

  it("undoes a change of case", () => {
    const rename = [{ from: "acme/a", to: "Acme/a" }];
    expect(planUndo(rename, ["Acme/a"]).skipped).toBe(0);
  });
});
