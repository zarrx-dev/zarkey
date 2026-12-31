import { beforeEach, describe, expect, it, vi } from "vitest";
import { copyCodeAfterFill } from "../autofill/fill-values";
import { copySecret } from "./clipboard";

const state = vi.hoisted(() => ({ copyCodeAfterFill: false }));

vi.mock("@zarkey/native", () => ({ totpNow: () => ({ code: "123456" }) }));
vi.mock("./clipboard", () => ({ copySecret: vi.fn() }));
vi.mock("./files", () => ({
  readSettings: () => ({ copyCodeAfterFill: state.copyCodeAfterFill }),
}));

const entry = {
  password: "pw",
  otpUri: "otpauth://totp/example?secret=ABC",
  fields: [],
  notes: [],
  raw: "",
};

type Request = Parameters<typeof copyCodeAfterFill>[1];

const request = (fields: Partial<Request>) =>
  ({ hasCodeField: false, hasPasswordField: true, ...fields }) as Request;

describe("copyCodeAfterFill", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.copyCodeAfterFill = true;
  });

  it("copies nothing with the setting off", async () => {
    state.copyCodeAfterFill = false;
    await copyCodeAfterFill(entry, request({}));
    expect(copySecret).not.toHaveBeenCalled();
  });

  it("copies the code after a password fill with the setting on", async () => {
    await copyCodeAfterFill(entry, request({}));
    expect(copySecret).toHaveBeenCalledWith("123456");
  });

  it("copies nothing when only the username was filled", async () => {
    await copyCodeAfterFill(entry, request({ hasPasswordField: false }));
    expect(copySecret).not.toHaveBeenCalled();
  });

  it("copies nothing when the screen has a code field", async () => {
    await copyCodeAfterFill(entry, request({ hasCodeField: true }));
    expect(copySecret).not.toHaveBeenCalled();
  });
});
