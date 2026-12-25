import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { syncRegistration } from "./registration.ts";

const register = vi.fn();
const update = vi.fn();
let registered: { id: string; js: string[] }[] = [];

beforeEach(() => {
  register.mockReset();
  update.mockReset();
  vi.stubGlobal("chrome", {
    storage: { local: { get: async () => ({}) } },
    permissions: { contains: async () => true },
    scripting: {
      getRegisteredContentScripts: async () => registered,
      registerContentScripts: register,
      updateContentScripts: update,
    },
  });
});

afterEach(() => vi.unstubAllGlobals());

describe("the save script's registration", () => {
  it("registers the built script", async () => {
    registered = [];
    await syncRegistration();
    expect(register).toHaveBeenCalledWith([
      expect.objectContaining({ id: "save", js: ["save.js"] }),
    ]);
  });

  it("moves an earlier build's registration to the new file", async () => {
    registered = [{ id: "save", js: ["content-scripts/save.js"] }];
    await syncRegistration();
    expect(update).toHaveBeenCalledWith([
      expect.objectContaining({ id: "save", js: ["save.js"] }),
    ]);
    expect(register).not.toHaveBeenCalled();
  });
});
