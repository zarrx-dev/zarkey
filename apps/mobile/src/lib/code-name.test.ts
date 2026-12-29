import { describe, expect, it } from "vitest";
import { privateCodeName, separateName } from "./code-name";

describe("separateName", () => {
  it("joins the issuer and the account", () => {
    expect(separateName("GitHub", "alex")).toBe("github/alex");
    expect(separateName("", "alex")).toBe("alex");
    expect(separateName("", "")).toBe("authenticator");
    expect(separateName("a/b", ".")).toBe("a_b");
  });
});

describe("privateCodeName", () => {
  it("leaves the account out of the path", () => {
    expect(privateCodeName("GitHub", "alex", [])).toBe("github/login");
    expect(privateCodeName("", "alex", [])).toBe("authenticator/login");
    expect(privateCodeName("alex@example.com", "alex@example.com", [])).toBe(
      "authenticator/login",
    );
  });

  it("numbers a name that is taken, ignoring case", () => {
    expect(
      privateCodeName("GitHub", "sam", ["GitHub/Login", "github/login-2"]),
    ).toBe("github/login-3");
  });
});
