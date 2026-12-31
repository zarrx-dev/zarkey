import { describe, expect, it, vi } from "vitest";
import { fillValues } from "../autofill/fill-values";
import { identityOf } from "./entry-type";
import { isDefaultLoginName, usernameFromName } from "./name-username";

vi.mock("@zarkey/native", () => ({ totpNow: vi.fn() }));
vi.mock("./clipboard", () => ({ copySecret: vi.fn() }));
vi.mock("./files", () => ({ readSettings: vi.fn() }));

const entry = { password: "pw", fields: [], notes: [], raw: "" };

describe("usernameFromName", () => {
  it.each(["login", "Login", "login-2", "LOGIN-13"])(
    "takes no username from %s",
    (name) => {
      expect(isDefaultLoginName(name)).toBe(true);
      expect(usernameFromName(`site.com/${name}`)).toBe("");
    },
  );

  it.each(["alex", "login-work", "mylogin", "login2", "login-"])(
    "takes %s as the username",
    (name) => {
      expect(usernameFromName(`site.com/${name}`)).toBe(name);
    },
  );
});

describe("a login under a suggested name", () => {
  it("fills no username", () => {
    expect(fillValues("site.com/login-2", entry).username).toBeNull();
    expect(fillValues("site.com/alex", entry).username).toBe("alex");
  });

  it("fills the username written inside", () => {
    const inside = { ...entry, login: "alex" };
    expect(fillValues("site.com/login", inside).username).toBe("alex");
  });

  it("shows no username", () => {
    expect(identityOf(entry, "site.com/login", "login")).toBe("");
    expect(identityOf(entry, "site.com/alex", "login")).toBe("alex");
  });
});
