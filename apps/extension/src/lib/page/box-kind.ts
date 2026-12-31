// What a focused box on a web page is for, if it is a login box at all.

import type { BoxKind } from "../drop-messages.ts";
import {
  autocompleteTokens,
  formButtons,
  labelsOf,
  SUBMIT_AND_IMAGE_TYPES,
  transparent,
  visible,
} from "./dom.ts";
import { findCode } from "./find-code.ts";
import { findLogin } from "./find-login.ts";
import { findSignup } from "./find-signup.ts";
import { look } from "./look.ts";
import { marksUsername } from "./rules.ts";
import {
  ACCOUNT_SAID,
  EMAIL_NAME,
  LOGIN_NAME,
  OTHER_FORM,
  OTHER_FORM_FOR_CODE,
  SIGN_IN_SAID,
  splitCamel,
} from "./words.ts";

/** Input types a login box can have. */
const TYPES = ["password", "text", "email", "tel", "number"];

function usable(el: HTMLInputElement): boolean {
  const type =
    TYPES.includes(el.type) || (el.type === "search" && marksUsername(el));
  return !el.disabled && !el.readOnly && type && visible(el);
}

/**
 * Whether the box wants the code, the account the code is sent to, or takes
 * either the password or the code.
 */
function codeRole(
  input: HTMLInputElement,
): "code" | "account" | "password-or-code" | null {
  const { fields, loginBoxes, passwordOrCode } = findCode();
  if (fields?.includes(input)) {
    return "code";
  }
  if (passwordOrCode === input) {
    return "password-or-code";
  }
  return loginBoxes.includes(input) ? "account" : null;
}

/** The texts the user reads for a box. */
function shownTexts(box: HTMLInputElement): string[] {
  return [
    box.placeholder,
    box.getAttribute("aria-label") ?? "",
    ...labelsOf(box),
  ].map((text) => text.trim().slice(0, 200));
}

function submitLabels(form: HTMLFormElement | null): string[] {
  return formButtons(form, SUBMIT_AND_IMAGE_TYPES).map((el) =>
    [el.textContent, el.value, el.getAttribute("aria-label")]
      .join(" ")
      .replace(/\s+/g, " "),
  );
}

/**
 * The first page of a two-page sign-in. Newsletter, search, contact and
 * checkout forms have email boxes too, so an email box alone is not enough.
 */
function asksForLogin(box: HTMLInputElement): boolean {
  // A search box gets here only when it is marked as the username.
  if (!["text", "email", "tel", "search"].includes(box.type)) {
    return false;
  }
  const form = box.form;
  const labels = submitLabels(form);
  if (labels.some((text) => OTHER_FORM.test(text))) {
    return false;
  }
  const hints = autocompleteTokens(box);
  const names = `${box.name} ${box.id}`;
  if (
    hints.includes("username") ||
    hints.includes("webauthn") ||
    LOGIN_NAME.test(names)
  ) {
    return true;
  }
  const isAccount =
    box.type === "email" ||
    hints.includes("email") ||
    EMAIL_NAME.test(names) ||
    shownTexts(box).some((text) => ACCOUNT_SAID.test(text));
  return (
    isAccount &&
    [
      window.location.pathname,
      // Read as attributes: an input named "action" would hide the property.
      form?.getAttribute("id"),
      form?.getAttribute("name"),
      form?.getAttribute("action"),
      ...labels,
    ].some((text) => SIGN_IN_SAID.test(splitCamel(text ?? "")))
  );
}

export function boxKind(input: HTMLInputElement): BoxKind | null {
  return look(() => kindOf(input));
}

function kindOf(input: HTMLInputElement): BoxKind | null {
  // The fill side does not reach into shadow roots.
  if (input.getRootNode() !== document || !usable(input)) {
    return null;
  }
  // A see-through box is one only when the scanner takes it for the code.
  if (transparent(input)) {
    return codeRole(input) === "code" ? "code" : null;
  }
  const fresh = findSignup().targets;
  const login = findLogin(input);
  const password = login?.password;
  if (input.type === "password") {
    if (fresh.includes(input)) {
      return "new-password";
    }
    // Left out there: masked, but not a password.
    if (!login?.passwords.includes(input)) {
      return null;
    }
    return codeRole(input) === "password-or-code" ? "login-or-code" : "login";
  }
  const role = codeRole(input);
  if (role === "code") {
    return "code";
  }
  if (password) {
    const signup =
      fresh.includes(password) ||
      fresh.some((el) => el.form !== null && el.form === password.form);
    return login.username === input && !signup ? "login" : null;
  }
  if (role === "account" && ["text", "email", "tel"].includes(input.type)) {
    return submitLabels(input.form).some((text) =>
      OTHER_FORM_FOR_CODE.test(text),
    )
      ? null
      : "login";
  }
  return asksForLogin(input) ? "login" : null;
}
