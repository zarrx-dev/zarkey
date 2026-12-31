import { beforeEach, describe, expect, it } from "vitest";
import { scanFocusedBox, scanIdentifierForm } from "./fill.ts";

function page(html: string): void {
  document.body.innerHTML = html;
}

function focus(selector: string): HTMLInputElement {
  const el = document.querySelector<HTMLInputElement>(selector);
  if (!el) {
    throw new Error("missing");
  }
  el.focus();
  return el;
}

beforeEach(() => {
  document.body.innerHTML = "";
});

describe("scanFocusedBox", () => {
  it("recognises a focused text box and writes the value with events", () => {
    page(`<input id="a" type="text" name="weird">`);
    const el = focus("#a");
    const events: string[] = [];
    el.addEventListener("input", () => events.push("input"));
    el.addEventListener("change", () => events.push("change"));
    expect(scanFocusedBox(null)).toEqual({ isBox: true, filled: false });
    expect(el.value).toBe("");
    expect(scanFocusedBox("482913")).toEqual({ isBox: true, filled: true });
    expect(el.value).toBe("482913");
    expect(events).toEqual(["input", "change"]);
  });

  it("leaves the box alone for an empty value", () => {
    page(`<input id="a" type="text" value="typed">`);
    const el = focus("#a");
    expect(scanFocusedBox("")).toEqual({ isBox: true, filled: false });
    expect(el.value).toBe("typed");
  });

  it("accepts tel, number, email and a box without a type", () => {
    for (const html of [
      `<input id="a" type="tel">`,
      `<input id="a" type="number">`,
      `<input id="a" type="email">`,
      `<input id="a">`,
    ]) {
      page(html);
      focus("#a");
      expect(scanFocusedBox(null).isBox).toBe(true);
    }
  });

  it("is not a box when nothing has the cursor", () => {
    page(`<input id="a" type="text">`);
    expect(scanFocusedBox(null)).toEqual({ isBox: false, filled: false });
    expect(document.querySelector<HTMLInputElement>("#a")?.value).toBe("");
  });

  it("is not a box when a visible password field exists", () => {
    page(`<input id="a" type="text"><input type="password">`);
    focus("#a");
    expect(scanFocusedBox("x")).toEqual({ isBox: false, filled: false });
    expect(document.querySelector<HTMLInputElement>("#a")?.value).toBe("");
  });

  it("ignores a hidden password field", () => {
    page(`<input id="a" type="text"><input type="password" hidden>`);
    focus("#a");
    expect(scanFocusedBox(null).isBox).toBe(true);
  });

  it("fills an unusually named username box beside PIN digits", () => {
    page(`<input id="a" name="weird">
      <input type="password" id="p" maxlength="1">`);
    const el = focus("#a");
    expect(scanIdentifierForm("alex").filled).toBe(false);
    expect(scanFocusedBox("alex").filled).toBe(true);
    expect(el.value).toBe("alex");
    expect(document.querySelector<HTMLInputElement>("#p")?.value).toBe("");
  });

  it("skips other kinds of focused elements and read-only boxes", () => {
    page(`<input id="a" type="checkbox">`);
    focus("#a");
    expect(scanFocusedBox(null).isBox).toBe(false);
    page(`<textarea id="a"></textarea>`);
    document.querySelector<HTMLTextAreaElement>("#a")?.focus();
    expect(scanFocusedBox(null).isBox).toBe(false);
    page(`<input id="a" type="text" readonly>`);
    focus("#a");
    expect(scanFocusedBox(null).isBox).toBe(false);
  });
});

describe("a login on a box that mentions a code", () => {
  it("is filled through the box with the cursor", () => {
    page(`<form><label for="a">Enter mobile number to get OTP</label>
      <input id="a"><button>Send OTP</button></form>`);
    const el = focus("#a");
    // What a login request tries first on a page without a password box.
    expect(scanIdentifierForm("9000000000").filled).toBe(false);
    expect(scanFocusedBox("9000000000").filled).toBe(true);
    expect(el.value).toBe("9000000000");
  });
});
