import { beforeEach, describe, expect, it, vi } from "vitest";
import { updateGeneratedEntry } from "../autofill/update-generated";

vi.mock("@zarkey/native", () => ({
  listEntries: () => ["site.com/new-261229-1000"],
}));
vi.mock("../../modules/zarkey-keystore", () => ({
  dropGeneratedPassword: vi.fn(),
  indexRemember: vi.fn(),
}));
vi.mock("./paths", () => ({ appPaths: { store: "/store" } }));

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

describe("updateGeneratedEntry", () => {
  beforeEach(() => vi.clearAllMocks());

  it("keeps the name and saves the content when other keys apply", async () => {
    const save = vi.fn<Save>(async (_entry, path) =>
      path === current
        ? { ok: true, path }
        : { ok: false, reason: "recipients" },
    );

    await updateGeneratedEntry(request, save, () => {});

    expect(save.mock.calls.map(([, path, from]) => [path, from])).toEqual([
      ["site.com/alex", current],
      [current, current],
    ]);
  });
});
