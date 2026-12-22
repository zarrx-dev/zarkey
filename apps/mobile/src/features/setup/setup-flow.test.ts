import { describe, expect, it } from "vitest";
import {
  type Connection,
  cloneStep,
  connectStep,
  continueTarget,
  namesMissingBranch,
  parseMode,
  showsFailure,
  withBranchFallback,
} from "./setup-flow";

describe("parseMode", () => {
  it("reads the known modes", () => {
    expect(parseMode("clone")).toBe("clone");
    expect(parseMode("new")).toBe("new");
    expect(parseMode("local")).toBe("local");
    expect(parseMode("add")).toBe("add");
    expect(parseMode(["add", "clone"])).toBe("add");
  });

  it("never takes a missing or unknown mode as clone", () => {
    expect(parseMode(undefined)).toBeNull();
    expect(parseMode("")).toBeNull();
    expect(parseMode("Clone")).toBeNull();
    expect(parseMode([])).toBeNull();
  });
});

describe("connectStep", () => {
  const otherStore: Connection = { result: "other-store", branch: "main" };
  const unnamed: Connection = { result: "other-store", branch: undefined };

  it("goes on when connected, also after a cancel", () => {
    for (const cancelled of [false, true]) {
      expect(connectStep({ result: "connected" }, 3, cancelled)).toEqual({
        kind: "connected",
      });
    }
  });

  it("offers the remote's store only when the phone's has no entries", () => {
    expect(connectStep(otherStore, 0, false)).toEqual({
      kind: "offer-store",
      branch: "main",
    });
    const refused = {
      kind: "failed",
      chip: "This remote already has another store",
    };
    for (const connection of [otherStore, unnamed]) {
      expect(connectStep(connection, 1, false)).toEqual(refused);
      expect(connectStep(connection, null, false)).toEqual(refused);
    }
  });

  it("asks for the branch when it is not known", () => {
    expect(connectStep(unnamed, 0, false)).toEqual({ kind: "ask-branch" });
    expect(connectStep({ result: "choose-branch" }, 2, false)).toEqual({
      kind: "ask-branch",
    });
  });

  it("fails for a repository that is not empty or has diverged", () => {
    expect(connectStep({ result: "not-empty" }, 0, false)).toEqual({
      kind: "failed",
      chip: "This repository is not empty",
    });
    expect(connectStep({ result: "diverged" }, 0, false)).toEqual({
      kind: "failed",
      chip: "This phone and the remote have different changes",
    });
  });

  it("returns to the form when cancelled", () => {
    const form = { kind: "form" };
    expect(connectStep({ result: "cancelled" }, 0, true)).toEqual(form);
    expect(connectStep({ result: "cancelled" }, 0, false)).toEqual(form);
    for (const connection of [
      otherStore,
      unnamed,
      { result: "not-empty" },
      { result: "diverged" },
      { result: "choose-branch" },
    ] satisfies Connection[]) {
      expect(connectStep(connection, 0, true)).toEqual(form);
    }
  });
});

describe("cloneStep", () => {
  it("takes a store or an empty repository", () => {
    expect(cloneStep("cloned")).toEqual({ kind: "take" });
    expect(cloneStep("empty")).toEqual({ kind: "take" });
  });

  it("refuses a repository without a store", () => {
    expect(cloneStep("no-store")).toEqual({
      kind: "failed",
      chip: "No store in this repository",
    });
  });

  it("asks for the branch when several could hold the store", () => {
    expect(cloneStep("choose-branch")).toEqual({ kind: "ask-branch" });
  });
});

describe("withBranchFallback", () => {
  const missing = new Error("invalid input: the remote has no branch main");
  const isMissing = (error: unknown) =>
    error instanceof Error && namesMissingBranch(error.message);
  const attempts = (failure: Error) => {
    const tried: (string | undefined)[] = [];
    const clone = async (branch: string | undefined) => {
      tried.push(branch);
      if (branch !== undefined) throw failure;
      return "cloned";
    };
    return { tried, clone };
  };

  it("clones without a branch when the remote lacks the named one", async () => {
    const { tried, clone } = attempts(missing);
    await expect(withBranchFallback("main", clone, isMissing)).resolves.toBe(
      "cloned",
    );
    expect(tried).toEqual(["main", undefined]);
  });

  it("passes any other failure on", async () => {
    const offline = new Error("could not resolve host");
    const { tried, clone } = attempts(offline);
    await expect(withBranchFallback("main", clone, isMissing)).rejects.toBe(
      offline,
    );
    expect(tried).toEqual(["main"]);
  });

  it("does not try twice without a branch", async () => {
    let calls = 0;
    const clone = async () => {
      calls += 1;
      throw missing;
    };
    await expect(withBranchFallback(undefined, clone, isMissing)).rejects.toBe(
      missing,
    );
    expect(calls).toBe(1);
  });
});

describe("showsFailure", () => {
  it("hides only an error that followed a cancel before connecting", () => {
    expect(showsFailure(false, true)).toBe(false);
    expect(showsFailure(false, false)).toBe(true);
    expect(showsFailure(true, true)).toBe(true);
    expect(showsFailure(true, false)).toBe(true);
  });
});

describe("continueTarget", () => {
  it("asks for the phone key after a clone", () => {
    expect(continueTarget("clone", false, false)).toBe("phone-key");
  });

  it("finishes setup or returns to Settings once connected", () => {
    expect(continueTarget("new", false, false)).toBe("created");
    expect(continueTarget("add", false, false)).toBe("back");
  });

  it("adds the phone when the store taken from the remote lacks its key", () => {
    expect(continueTarget("new", true, false)).toBe("add-phone");
    expect(continueTarget("add", true, false)).toBe("add-phone");
    expect(continueTarget("new", true, true)).toBe("created");
    expect(continueTarget("add", true, true)).toBe("back");
  });
});
