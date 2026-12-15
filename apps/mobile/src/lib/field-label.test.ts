import { describe, expect, it } from "vitest";
import { fieldLabel, isMultiline, valueLines } from "./field-label";

describe("fieldLabel", () => {
  it("turns dashes and underscores into spaces and capitalises each word", () => {
    expect(fieldLabel("recovery-codes")).toBe("Recovery Codes");
    expect(fieldLabel("backup_email")).toBe("Backup Email");
    expect(fieldLabel("api key")).toBe("Api Key");
  });

  it("keeps the rest of each word as typed", () => {
    expect(fieldLabel("SSH-key")).toBe("SSH Key");
    expect(fieldLabel("pin")).toBe("Pin");
  });

  it("copes with odd input", () => {
    expect(fieldLabel("--a__b--")).toBe("A B");
    expect(fieldLabel("")).toBe("");
  });
});

describe("multiline values", () => {
  it("splits on newlines", () => {
    expect(valueLines("a\nb\nc")).toEqual(["a", "b", "c"]);
    expect(valueLines("single")).toEqual(["single"]);
    expect(isMultiline("a\nb")).toBe(true);
    expect(isMultiline("a")).toBe(false);
  });
});
