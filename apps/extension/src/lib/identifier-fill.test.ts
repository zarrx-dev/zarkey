import { beforeEach, describe, expect, it } from "vitest";
import { scanIdentifierForm, scanLoginForm } from "./fill.ts";

function page(html: string): void {
  document.body.innerHTML = html;
}

function input(selector: string): HTMLInputElement {
  const el = document.querySelector<HTMLInputElement>(selector);
  if (!el) {
    throw new Error(`missing ${selector}`);
  }
  return el;
}

const googleLike = `<form>
  <input type="email" name="identifier" id="identifierId" autocomplete="username">
  <button>Next</button>
</form>`;

beforeEach(() => {
  document.body.innerHTML = "";
});

/** Masked boxes that are not passwords. */
const masked = [
  [
    "PIN digits",
    `<input type="password" maxlength="1"><input type="password" maxlength="1">`,
  ],
  ["a security answer", `<input type="password" name="securityAnswer">`],
  ["a card number", `<input type="password" name="cardNumber">`],
];

describe("scanIdentifierForm", () => {
  it("detects a Google-like identifier page", () => {
    page(googleLike);
    expect(scanIdentifierForm(null)).toEqual({
      isIdentifierPage: true,
      filled: false,
      isEmail: true,
    });
    expect(input("#identifierId").value).toBe("");
  });

  it("is not an identifier page when a password field is visible", () => {
    page(`${googleLike}<input type="password">`);
    expect(scanIdentifierForm(null).isIdentifierPage).toBe(false);
  });

  it("ignores a hidden password field", () => {
    page(`${googleLike}<input type="password" style="display:none">`);
    expect(scanIdentifierForm(null).isIdentifierPage).toBe(true);
  });

  it.each(masked)("fills the username beside %s", (_name, boxes) => {
    page(`<form><input name="username" id="u">${boxes}</form>`);
    expect(scanLoginForm({ username: "alex", password: "s3cret" })).toEqual({
      hasPassword: false,
      usernameFilled: false,
      passwordFilled: false,
    });
    expect(scanIdentifierForm("alex").filled).toBe(true);
    expect(input("#u").value).toBe("alex");
    for (const el of document.querySelectorAll<HTMLInputElement>(
      "input[type=password]",
    )) {
      expect(el.value).toBe("");
    }
  });

  it("is not an identifier page for a normal login form", () => {
    page(`<form><input name="username" id="u"><input type="password"></form>`);
    expect(scanIdentifierForm("alex").isIdentifierPage).toBe(false);
    expect(input("#u").value).toBe("");
  });

  it("is not an identifier page for a search box or an unrelated field", () => {
    page(`<input type="search" name="q"><input type="text" name="city">`);
    expect(scanIdentifierForm(null).isIdentifierPage).toBe(false);
  });

  it("fills only the username and fires input and change", () => {
    page(googleLike);
    const events: string[] = [];
    const el = input("#identifierId");
    for (const type of ["input", "change"]) {
      el.addEventListener(type, () => events.push(type));
    }
    expect(scanIdentifierForm("alex@example.com")).toEqual({
      isIdentifierPage: true,
      filled: true,
      isEmail: true,
    });
    expect(el.value).toBe("alex@example.com");
    expect(events).toEqual(["input", "change"]);
  });

  it("does not report an empty username as filled", () => {
    page(googleLike);
    input("#identifierId").value = "typed";
    expect(scanIdentifierForm("")).toEqual({
      isIdentifierPage: true,
      filled: false,
      isEmail: true,
    });
    expect(input("#identifierId").value).toBe("typed");
  });

  const twoBoxes = `<input type="email" id="news">
    <input type="email" id="signin"><input type="text" id="city">`;

  it("fills the matching box with the cursor, not the one above it", () => {
    page(twoBoxes);
    input("#signin").focus();
    scanIdentifierForm("alex@example.com");
    expect(input("#signin").value).toBe("alex@example.com");
    expect(input("#news").value).toBe("");
  });

  it.each(["", "#city"])(
    "fills the first one without a focused match (%s)",
    (focused) => {
      page(twoBoxes);
      if (focused) {
        input(focused).focus();
      }
      scanIdentifierForm("alex@example.com");
      expect(input("#news").value).toBe("alex@example.com");
      expect(input("#signin").value).toBe("");
      expect(input("#city").value).toBe("");
    },
  );

  it.each(["text", "email", "tel"])("counts a webauthn %s box", (type) => {
    page(`<input type="${type}" name="x" autocomplete="webauthn">`);
    expect(scanIdentifierForm("alex").filled).toBe(true);
    expect(input("input").value).toBe("alex");
  });

  it("counts a search box only when it is marked as the username", () => {
    page(`<input type="search" name="login">`);
    expect(scanIdentifierForm("alex").filled).toBe(false);
    page(`<input type="search" autocomplete="username">`);
    expect(scanIdentifierForm("alex").filled).toBe(true);
  });

  it("calls a plain text field a username field", () => {
    page(`<input type="text" name="login">`);
    expect(scanIdentifierForm("alex").isEmail).toBe(false);
    expect(input("[name=login]").value).toBe("alex");
  });
});

describe("scanLoginForm with only a password", () => {
  it("fills the password and leaves the username alone", () => {
    page(`<input type="text" name="username" value="kept">
      <input type="password" name="pw">`);
    const result = scanLoginForm({ password: "s3cret" });
    expect(result.passwordFilled).toBe(true);
    expect(result.usernameFilled).toBe(false);
    expect(input("[name=username]").value).toBe("kept");
    expect(input("[name=pw]").value).toBe("s3cret");
  });
});
