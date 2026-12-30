import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  dropGeneratedPassword,
  showToast,
} from "../../modules/zarkey-keystore";
import { MAX_NAME_TRIES } from "../autofill/generated-entry";
import { updateGeneratedEntry } from "../autofill/update-generated";

const state = vi.hoisted(() => ({
  entries: [] as string[],
  encryptNames: false,
}));

vi.mock("@zarkey/native", () => ({
  listEntries: () => state.entries,
}));
vi.mock("../../modules/zarkey-keystore", () => ({
  dropGeneratedPassword: vi.fn(),
  indexRemember: vi.fn(),
  showToast: vi.fn(),
}));
vi.mock("./paths", () => ({ appPaths: { store: "/store" } }));
vi.mock("./encrypt-names", () => ({
  encryptNamesEnabled: () => state.encryptNames,
}));

const current = "site.com/new-261229-1000";
const request = {
  kind: "updateGenerated" as const,
  recordId: "record",
  currentPath: current,
  path: "site.com",
  password: "secret",
  username: "alex",
  url: "https://site.com",
  appPackage: null,
};

type Save = Parameters<typeof updateGeneratedEntry>[1];

const saved = () => vi.fn<Save>(async (_entry, path) => ({ ok: true, path }));
const targets = (save: ReturnType<typeof saved>) =>
  save.mock.calls.map(([, path, from]) => [path, from]);

describe("updateGeneratedEntry", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.entries = [current];
    state.encryptNames = false;
  });

  it("keeps the name and saves the content when other keys apply", async () => {
    const save = vi.fn<Save>(async (_entry, path) =>
      path === current
        ? { ok: true, path }
        : { ok: false, reason: "recipients" },
    );

    await updateGeneratedEntry(request, save, () => {});

    expect(targets(save)).toEqual([
      ["site.com/alex", current],
      [current, current],
    ]);
  });

  it.each(["site.com/login", "site.com/login-2", "site.com/Work", current])(
    "never renames %s with encrypted usernames, and writes the username inside",
    async (path) => {
      state.entries = [path];
      state.encryptNames = true;
      const save = saved();

      await updateGeneratedEntry(
        { ...request, currentPath: path, appPackage: "com.site" },
        save,
        () => {},
      );

      expect(targets(save)).toEqual([[path, path]]);
      expect(save.mock.calls[0]?.[0].login).toBeUndefined();
      expect(save.mock.calls[0]?.[0].fields).toEqual([
        { key: "username", value: "alex" },
        { key: "url", value: "https://site.com" },
        { key: "app", value: "com.site" },
      ]);
    },
  );

  it("keeps a suggested name after the setting was switched off", async () => {
    state.entries = ["site.com/login-2"];
    const save = saved();

    await updateGeneratedEntry(
      { ...request, currentPath: "site.com/login-2" },
      save,
      () => {},
    );

    expect(targets(save)).toEqual([["site.com/login-2", "site.com/login-2"]]);
  });

  it("rewrites nothing when there is no username to add", async () => {
    state.entries = ["site.com/login"];
    const save = saved();

    await updateGeneratedEntry(
      { ...request, currentPath: "site.com/login", username: null },
      save,
      () => {},
    );

    expect(save).not.toHaveBeenCalled();
  });

  it("creates an unsaved entry under the next free suggested name", async () => {
    state.entries = ["site.com/login"];
    state.encryptNames = true;
    const save = vi.fn<Save>(async (_entry, path) =>
      path === "site.com/login-3"
        ? { ok: true, path }
        : { ok: false, reason: "exists" },
    );

    await updateGeneratedEntry(
      { ...request, currentPath: "site.com/gone" },
      save,
      () => {},
    );

    expect(targets(save)).toEqual([
      ["site.com/login-2", null],
      ["site.com/login-3", null],
    ]);
  });

  it("drops the record and says nothing after a save", async () => {
    await expect(
      updateGeneratedEntry(request, saved(), () => {}),
    ).resolves.toBeNull();

    expect(dropGeneratedPassword).toHaveBeenCalledWith("record");
    expect(showToast).not.toHaveBeenCalled();
  });

  it("hands an unsaved login that cannot be saved to the form", async () => {
    state.entries = [];
    const save = vi.fn<Save>(async () => ({ ok: false, reason: "failed" }));

    await expect(updateGeneratedEntry(request, save, () => {})).resolves.toBe(
      "failed",
    );

    expect(dropGeneratedPassword).toHaveBeenCalledWith("record");
    expect(showToast).not.toHaveBeenCalled();
  });

  it("hands an unsaved login to the form when every name is taken", async () => {
    state.entries = [];
    const save = vi.fn<Save>(async () => ({ ok: false, reason: "exists" }));

    await expect(updateGeneratedEntry(request, save, () => {})).resolves.toBe(
      "exists",
    );

    expect(save).toHaveBeenCalledTimes(MAX_NAME_TRIES);
    expect(dropGeneratedPassword).toHaveBeenCalledWith("record");
  });

  it("hands an unsaved login to the form when saving throws", async () => {
    state.entries = [];
    const save = vi.fn<Save>(async () => {
      throw new Error("expired key");
    });

    await expect(updateGeneratedEntry(request, save, () => {})).resolves.toBe(
      "failed",
    );

    expect(dropGeneratedPassword).toHaveBeenCalledWith("record");
  });

  it.each(["failed", "exists"] as const)(
    "keeps the record of a saved entry when saving it answers %s",
    async (reason) => {
      const save = vi.fn<Save>(async () => ({ ok: false, reason }));

      await expect(
        updateGeneratedEntry(request, save, () => {}),
      ).resolves.toBeNull();

      expect(showToast).toHaveBeenCalledWith("Could not add the username");
      expect(dropGeneratedPassword).not.toHaveBeenCalled();
    },
  );

  it("does not try the current name after a rename that failed", async () => {
    const save = vi.fn<Save>(async () => ({ ok: false, reason: "failed" }));

    await expect(
      updateGeneratedEntry(request, save, () => {}),
    ).resolves.toBeNull();

    expect(save).toHaveBeenCalledTimes(1);
    expect(showToast).toHaveBeenCalledWith("Could not add the username");
  });

  it.each([null, "  "])(
    "stays quiet when a saved entry fails with the username %j",
    async (username) => {
      const save = vi.fn<Save>(async () => ({ ok: false, reason: "failed" }));

      await expect(
        updateGeneratedEntry({ ...request, username }, save, () => {}),
      ).resolves.toBeNull();

      expect(save).toHaveBeenCalled();
      expect(showToast).not.toHaveBeenCalled();
      expect(dropGeneratedPassword).not.toHaveBeenCalled();
    },
  );
});
