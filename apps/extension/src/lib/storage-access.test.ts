import { afterEach, describe, expect, it, vi } from "vitest";
import { lockStorage } from "./storage-access.ts";

function stub(local: object): void {
  vi.stubGlobal("chrome", { storage: { local } });
}

afterEach(() => vi.unstubAllGlobals());

describe("closing local storage to content scripts", () => {
  it("allows trusted contexts only", async () => {
    const setAccessLevel = vi.fn(async () => {});
    stub({ setAccessLevel });
    await lockStorage();
    expect(setAccessLevel).toHaveBeenCalledWith({
      accessLevel: "TRUSTED_CONTEXTS",
    });
  });

  it("does nothing in a browser without the method", async () => {
    stub({});
    await expect(lockStorage()).resolves.toBeUndefined();
  });

  it("does not fail when the browser refuses", async () => {
    stub({
      setAccessLevel: async () => {
        throw new Error("not for this area");
      },
    });
    await expect(lockStorage()).resolves.toBeUndefined();
  });
});
