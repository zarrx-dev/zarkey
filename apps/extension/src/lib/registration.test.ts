import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { syncRegistration } from "./registration.ts";

const register = vi.fn();
const update = vi.fn();
const unregister = vi.fn();
let registered: { id: string; js: string[] }[] = [];
let stored: Record<string, unknown> = {};

beforeEach(() => {
  register.mockReset();
  update.mockReset();
  unregister.mockReset();
  registered = [];
  stored = {};
  vi.stubGlobal("chrome", {
    storage: { local: { get: async () => stored } },
    permissions: { contains: async () => true },
    scripting: {
      getRegisteredContentScripts: async ({ ids }: { ids: string[] }) =>
        registered.filter((s) => ids.includes(s.id)),
      registerContentScripts: register,
      updateContentScripts: update,
      unregisterContentScripts: unregister,
    },
  });
});

afterEach(() => vi.unstubAllGlobals());

const script = (id: string) =>
  expect.objectContaining({
    id,
    js: [`${id}.js`],
    runAt: "document_idle",
    allFrames: false,
  });

describe("the save script's registration", () => {
  it("registers the built script", async () => {
    await syncRegistration();
    expect(register).toHaveBeenCalledWith([script("save")]);
  });

  it("moves an earlier build's registration to the new file", async () => {
    registered = [{ id: "save", js: ["content-scripts/save.js"] }];
    await syncRegistration();
    expect(update).toHaveBeenCalledWith([script("save")]);
    expect(register).not.toHaveBeenCalledWith([script("save")]);
  });
});

describe("the login boxes script's registration", () => {
  it("is registered beside the save script", async () => {
    await syncRegistration();
    expect(register).toHaveBeenCalledWith([script("boxes")]);
    expect(register).toHaveBeenCalledTimes(2);
  });

  it.each([
    ["showInBoxes", "boxes", "save"],
    ["offerSave", "save", "boxes"],
  ])("goes by its own switch: %s off", async (key, off, on) => {
    stored = { [key]: false };
    registered = [
      { id: "save", js: ["save.js"] },
      { id: "boxes", js: ["boxes.js"] },
    ];
    await syncRegistration();
    expect(unregister.mock.calls).toEqual([[{ ids: [off] }]]);
    expect(update.mock.calls).toEqual([[[script(on)]]]);
  });

  it("is registered even when the other one fails", async () => {
    register.mockRejectedValueOnce(new Error("no"));
    await syncRegistration();
    expect(register).toHaveBeenCalledWith([script("boxes")]);
  });
});
