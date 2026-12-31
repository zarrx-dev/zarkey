// The example forms the phone's detection is tested with too (SharedFormsTest.kt).

import { beforeEach, describe, expect, it } from "vitest";
import shared from "../../../../../test-fixtures/login-forms.json";
import { boxKind } from "./box-kind.ts";
import { findCode } from "./find-code.ts";

type Expected = string | { phone: string; browser: string };

interface Box {
  expect: Expected;
  why?: string;
  label?: string;
  [attribute: string]: unknown;
}

interface Form {
  name: string;
  button?: string;
  path?: string;
  boxes: Box[];
}

const forms = shared.forms as unknown as Form[];
/** Keys of a box that are not HTML attributes. */
const NOT_ATTRIBUTES = ["label", "expect", "why"];

function build(form: Form): HTMLInputElement[] {
  window.history.replaceState(null, "", form.path ?? "/");
  const element = document.createElement("form");
  const inputs = form.boxes.map((box) => {
    const input = document.createElement("input");
    for (const [name, value] of Object.entries(box)) {
      if (!NOT_ATTRIBUTES.includes(name)) {
        input.setAttribute(name, String(value));
      }
    }
    if (box.label === undefined) {
      element.append(input);
    } else {
      // Wrapped, so that no id has to be made up that the phone would not see.
      const label = document.createElement("label");
      label.append(box.label, input);
      element.append(label);
    }
    return input;
  });
  if (form.button !== undefined) {
    const button = document.createElement("button");
    button.textContent = form.button;
    element.append(button);
  }
  document.body.replaceChildren(element);
  return inputs;
}

function found(input: HTMLInputElement): string {
  switch (boxKind(input)) {
    case "login":
      return input.type === "password" ? "password" : "username";
    case "login-or-code":
      return "password-or-code";
    case null:
      return "none";
    default:
      return boxKind(input) as string;
  }
}

function boxName(box: Box, index: number): string {
  const called = box.name ?? box["aria-label"] ?? box.label ?? "";
  return `box ${index + 1} (${called})`;
}

beforeEach(() => {
  document.body.innerHTML = "";
  window.history.replaceState(null, "", "/");
});

describe("the shared forms", () => {
  it.each(forms)("$name", (form) => {
    const inputs = build(form);
    const actual: Record<string, string> = {};
    const wanted: Record<string, string> = {};
    form.boxes.forEach((box, i) => {
      const key = `${form.name}, ${boxName(box, i)}`;
      actual[key] = found(inputs[i]);
      wanted[key] =
        typeof box.expect === "string" ? box.expect : box.expect.browser;
    });
    expect(actual).toEqual(wanted);
  });

  it("says why wherever phone and browser differ", () => {
    const silent = forms.flatMap((form) =>
      form.boxes
        .filter((box) => typeof box.expect !== "string" && !box.why)
        .map((box) => `${form.name}: ${box.name}`),
    );
    expect(silent).toEqual([]);
  });
});

describe("the shared wordings", () => {
  it.each(shared.wordings)("$text", ({ text, asks }) => {
    // A password is offered on a masked box; an account is asked on a plain one.
    const input = document.createElement("input");
    input.type = asks === "password" ? "password" : "text";
    input.placeholder = text;
    document.body.replaceChildren(input);
    const { loginBoxes, passwordOrCode } = findCode();
    expect(loginBoxes.includes(input), "asks for the account").toBe(
      asks === "username",
    );
    expect(passwordOrCode === input, "password or code").toBe(
      asks === "password",
    );
  });
});
