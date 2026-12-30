import { describe, expect, it } from "vitest";
import { entryKind, SECURITY_OPTIONS } from "./entry-type";

const fields = (...pairs: [string, string][]) =>
  pairs.map(([key, value]) => ({ key, value }));

describe("entryKind for Wi-Fi without ssid", () => {
  it.each([...SECURITY_OPTIONS])(
    "stays Wi-Fi with %s after a move",
    (security) => {
      const list = fields(["security", security]);
      expect(entryKind(list, "wifi/HomeNet")).toBe("wifi");
      expect(entryKind(list, "personal/HomeNet")).toBe("wifi");
      expect(entryKind(list, "HomeNet")).toBe("wifi");
    },
  );

  it("ignores case and outer spaces", () => {
    expect(entryKind(fields(["Security", " wpa3 "]), "work/HomeNet")).toBe(
      "wifi",
    );
  });

  it.each(["login", "username", "user", "url"])(
    "stays a login with a filled %s",
    (key) => {
      const list = fields(["security", "WPA2"], [key, "x"]);
      expect(entryKind(list, "work/site.com")).toBe("login");
    },
  );

  it("does not count an empty username", () => {
    const list = fields(["username", " "], ["security", "WPA2"]);
    expect(entryKind(list, "work/HomeNet")).toBe("wifi");
  });

  it.each(["two-factor", "high", ""])(
    "stays a login with security %j",
    (value) => {
      expect(entryKind(fields(["security", value]), "work/site.com")).toBe(
        "login",
      );
    },
  );

  it.each([
    "router/admin",
    "Router/Admin",
    "router/root",
    "work/login-2",
    "work/alex@mail.test",
    "github.com/alex",
    "github.com/work/alex",
  ])("is a login at %s", (path) => {
    expect(entryKind(fields(["security", "WPA2"]), path)).toBe("login");
  });

  it.each([
    ["login", "personal/HomeNet", "otpauth://totp/x?secret=A"],
    ["wifi", "personal/HomeNet", ""],
    ["wifi", "personal/HomeNet", undefined],
    ["wifi", "wifi/admin", undefined],
    ["wifi", "wifi/HomeNet", "otpauth://totp/x?secret=A"],
  ])("is %s at %s with code %j", (kind, path, otpUri) => {
    expect(entryKind(fields(["security", "WPA2"]), path, otpUri)).toBe(kind);
  });

  it("keeps any security value inside a wifi folder", () => {
    const list = fields(["security", "WPA2-Enterprise"], ["user", "alex"]);
    expect(entryKind(list, "wi-fi/Office")).toBe("wifi");
  });

  it("leaves a note in a notes folder", () => {
    const list = fields(["security", "WPA2"]);
    expect(entryKind(list, "notes/router")).toBe("note");
  });

  it.each([
    ["card", fields(["number", "4111"], ["cvv", "123"])],
    ["bank", fields(["account", "1"], ["ifsc", "X"])],
    ["id", fields(["document", "PAN"])],
    ["server", fields(["host", "10.0.0.5"])],
    ["api", fields(["key", "ci"])],
  ])("leaves a %s with a security field", (kind, own) => {
    const list = [...own, ...fields(["security", "WPA2"])];
    expect(entryKind(list, "work/entry")).toBe(kind);
  });
});
