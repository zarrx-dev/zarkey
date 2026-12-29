import { beforeEach, describe, expect, it, vi } from "vitest";
import { saveLoginInBackground } from "../autofill/save-login";

const state = vi.hoisted(() => ({
  entries: [] as string[],
  encryptNames: false,
}));

// The form is built by a screen, which cannot load here.
vi.mock("../features/vault/edit-screen", () => ({
  entryFromForm: () => ({}),
  formFromSave: () => ({}),
  pathOf: () => "github.com/new",
  storedPaths: () => state.entries,
}));
vi.mock("../../modules/zarkey-keystore", () => ({
  indexRemember: vi.fn(),
  showToast: vi.fn(),
}));
vi.mock("./encrypt-names", () => ({
  encryptNamesEnabled: () => state.encryptNames,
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
    ["on", true, "github.com/login"],
    ["on", true, "github.com/alex"],
    ["off", false, "github.com/login"],
  ])(
    "saves nothing with the setting %s when the site has %s",
    async (_, on, entry) => {
      state.encryptNames = on;
      state.entries = [entry];
      const save = saved();

      expect(await saveLoginInBackground(request, save)).toBe("hasLogin");
      expect(save).not.toHaveBeenCalled();
    },
  );

  it.each([true, false])(
    "saves beside another account (setting %s)",
    async (on) => {
      state.encryptNames = on;
      state.entries = ["github.com/sam"];
      const save = saved();

      expect(await saveLoginInBackground(request, save)).toBeNull();
      expect(save).toHaveBeenCalledTimes(1);
    },
  );
});
