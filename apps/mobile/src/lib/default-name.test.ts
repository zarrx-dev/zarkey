import { describe, expect, it } from "vitest";
import { defaultName } from "./default-name";

describe("defaultName", () => {
  it.each([
    ["login", "login"],
    ["server", "login"],
    ["wifi", "network"],
    ["bank", "account"],
  ] as const)("names a new %s %s", (kind, name) => {
    expect(defaultName(kind, "github.com", [])).toBe(name);
  });

  it("numbers a name the folder already has", () => {
    const paths = ["github.com/login", "github.com/login-2"];
    expect(defaultName("login", "github.com", paths.slice(0, 1))).toBe(
      "login-2",
    );
    expect(defaultName("login", "github.com", paths)).toBe("login-3");
  });

  it("takes the first free number", () => {
    const paths = ["wifi/network", "wifi/network-3"];
    expect(defaultName("wifi", "wifi", paths)).toBe("network-2");
  });

  it("ignores case and a trailing slash", () => {
    expect(defaultName("bank", "Bank/HDFC/", ["bank/hdfc/Account"])).toBe(
      "account-2",
    );
  });

  it("looks only in that folder", () => {
    const paths = ["work/github.com/login", "github.com/login/old", "login"];
    expect(defaultName("login", "github.com", paths)).toBe("login");
    expect(defaultName("login", "", paths)).toBe("login-2");
  });
});
