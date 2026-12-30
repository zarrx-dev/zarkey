import { beforeEach, describe, expect, it, vi } from "vitest";
import { saveLoginInBackground } from "../autofill/save-login";

const state = vi.hoisted(() => ({
  entries: [] as string[],
  encryptNames: false,
}));

// The form is built by a screen, which cannot load here.
// Its path is the one the real form gives: the username, the site alone, or a plain name.
vi.mock("../features/vault/edit-screen", () => ({
  entryFromForm: () => ({}),
  formFromSave: (from: { username: string | null }) => from,
  pathOf: ({ username }: { username: string | null }) => {
    if (state.encryptNames) return "github.com/login-9";
    return username ? `github.com/${username}` : "github.com";
  },
  storedPaths: () => state.entries,
}));
vi.mock("../../modules/zarkey-keystore", () => ({
  indexRemember: vi.fn(),
  showToast: vi.fn(),
}));

const request = {
  kind: "save" as const,
  path: "github.com",
  url: "https://github.com",
  appPackage: null,
  username: "alex",
  password: "secret",
};

type Save = Parameters<typeof saveLoginInBackground>[1];

const saved = () => vi.fn<Save>(async (_entry, path) => ({ ok: true, path }));

describe("saveLoginInBackground", () => {
  beforeEach(() => {
    state.entries = [];
    state.encryptNames = false;
  });

  it.each([
    [true, "github.com/login"],
    [true, "github.com/alex"],
    [true, "github.com/Work"],
    [true, "github.com"],
    [false, "github.com/login"],
    [false, "github.com/Work"],
    [false, "github.com"],
  ])("saves nothing (setting %s) when the site has %s", async (on, entry) => {
    state.encryptNames = on;
    state.entries = [entry];
    const save = saved();

    expect(await saveLoginInBackground(request, save)).toBe("hasLogin");
    expect(save).not.toHaveBeenCalled();
  });

  it.each([true, false])(
    "saves beside another email address and other sites (setting %s)",
    async (on) => {
      state.encryptNames = on;
      state.entries = ["github.com/sam@mail.test", "example.org/login"];
      const save = saved();

      expect(await saveLoginInBackground(request, save)).toBeNull();
      expect(save).toHaveBeenCalledTimes(1);
    },
  );

  it.each([
    ["alex", "github.com/Alex"],
    [null, "github.com"],
  ])("reports a taken path for the username %s", async (username, entry) => {
    state.entries = [entry, "github.com/Work"];
    const save = vi.fn<Save>(async () => ({ ok: false, reason: "exists" }));

    expect(await saveLoginInBackground({ ...request, username }, save)).toBe(
      "exists",
    );
  });
});
