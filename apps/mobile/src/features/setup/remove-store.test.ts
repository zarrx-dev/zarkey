import { beforeEach, describe, expect, it, vi } from "vitest";
import { removeStoreAndRemote } from "./remove-store";

const calls = vi.hoisted(() => ({
  removeStore: vi.fn(),
  forgetLastUsed: vi.fn(),
  clearSiteIcons: vi.fn(),
}));

vi.mock("@zarkey/native", () => ({ removeStore: calls.removeStore }));
vi.mock("../../../modules/zarkey-keystore", () => ({ forgetStore: vi.fn() }));
vi.mock("../../lib/last-used", () => ({
  forgetLastUsed: calls.forgetLastUsed,
}));
vi.mock("../../lib/site-icons", () => ({
  clearSiteIcons: calls.clearSiteIcons,
}));
vi.mock("../../lib/paths", () => ({ appPaths: {} }));
vi.mock("./setup-files", () => ({
  removeIfPresent: vi.fn(),
  removeIncomingStores: vi.fn(),
}));

beforeEach(() => vi.resetAllMocks());

describe("removing the store", () => {
  it("forgets the sites used and their icons", () => {
    removeStoreAndRemote();
    expect(calls.forgetLastUsed).toHaveBeenCalled();
    expect(calls.clearSiteIcons).toHaveBeenCalled();
  });

  it("keeps them when the store cannot be removed", () => {
    calls.removeStore.mockImplementation(() => {
      throw new Error("busy");
    });
    expect(() => removeStoreAndRemote()).toThrow("busy");
    expect(calls.forgetLastUsed).not.toHaveBeenCalled();
    expect(calls.clearSiteIcons).not.toHaveBeenCalled();
  });
});
