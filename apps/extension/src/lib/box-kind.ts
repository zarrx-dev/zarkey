// What a focused box on a web page is for, if it is a login box at all.

import type { BoxKind } from "./drop-messages.ts";
import { scanCodeForm, scanLoginForm, scanSignupForm } from "./fill.ts";
import { visible } from "./submitted.ts";

/** Input types a login box can have. */
const TYPES = ["password", "text", "email", "tel", "number"];

const NAMES_LOGIN = /user|login|identifier/i;
const SAYS_SIGN_IN =
  /(?<![a-z])(sign[ _-]?in|log[ _-]?in|o?auth(?!or)|signin|login)/i;
const SAYS_OTHER = /\b(subscribe|search|send|sign[ _-]?up)\b/i;
/** For a box that says a code is sent to it, "Send" is how it signs in. */
const SAYS_NOT_LOGIN = /\b(subscribe|search|sign[ _-]?up)\b/i;
const SAYS_ACCOUNT =
  /\b(e[-_ ]?mail|(mobile|phone)\s*(number|no\b)|user[-_ ]?(name|id))\b/i;

function tokens(el: HTMLInputElement): string[] {
  return (el.getAttribute("autocomplete") ?? "").toLowerCase().split(/\s+/);
}

function usable(el: HTMLInputElement): boolean {
  const type =
    TYPES.includes(el.type) ||
    // Some sign-in pages make the username box a search box.
    (el.type === "search" && tokens(el).includes("username"));
  return !el.disabled && !el.readOnly && type && visible(el);
}

function transparent(el: HTMLInputElement): boolean {
  const win = el.ownerDocument.defaultView ?? window;
  return Number.parseFloat(win.getComputedStyle(el).opacity) === 0;
}

/**
 * Whether the box wants the code, the account the code is sent to, or takes
 * either the password or the code.
 */
function codeRole(
  input: HTMLInputElement,
): "code" | "account" | "password-or-code" | null {
  let code: HTMLInputElement[] = [];
  let accounts: HTMLInputElement[] = [];
  let either: HTMLInputElement | undefined;
  scanCodeForm(null, {
    fields: (fields) => {
      code = fields;
    },
    loginBoxes: (boxes) => {
      accounts = boxes;
    },
    passwordOrCode: (box) => {
      either = box;
    },
  });
  if (code.includes(input)) {
    return "code";
  }
  if (either === input) {
    return "password-or-code";
  }
  return accounts.includes(input) ? "account" : null;
}

/** The texts the user reads for a box. */
function shownTexts(box: HTMLInputElement): string[] {
  return [
    box.placeholder,
    box.getAttribute("aria-label") ?? "",
    ...Array.from(box.labels ?? [], (label) => label.textContent ?? ""),
  ].map((text) => text.trim().slice(0, 200));
}

function newPasswords(): HTMLInputElement[] {
  let found: HTMLInputElement[] = [];
  scanSignupForm(null, undefined, (targets) => {
    found = targets;
  });
  return found;
}

function submitLabels(form: HTMLFormElement | null): string[] {
  if (!form) {
    return [];
  }
  return Array.from(
    document.querySelectorAll<HTMLButtonElement | HTMLInputElement>(
      "button, input",
    ),
  )
    .filter(
      (el) =>
        el.form === form &&
        (el.type === "submit" || el.type === "image") &&
        visible(el),
    )
    .map((el) =>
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
  if (labels.some((text) => SAYS_OTHER.test(text))) {
    return false;
  }
  const hints = tokens(box);
  const names = `${box.name} ${box.id}`;
  if (
    hints.includes("username") ||
    hints.includes("webauthn") ||
    NAMES_LOGIN.test(names)
  ) {
    return true;
  }
  const isAccount =
    box.type === "email" ||
    hints.includes("email") ||
    /e-?mail/i.test(names) ||
    shownTexts(box).some((text) => SAYS_ACCOUNT.test(text));
  return (
    isAccount &&
    [
      window.location.pathname,
      // Read as attributes: an input named "action" would hide the property.
      form?.getAttribute("id"),
      form?.getAttribute("name"),
      form?.getAttribute("action"),
      ...labels,
    ].some((text) =>
      SAYS_SIGN_IN.test((text ?? "").replace(/([a-z])([A-Z])/g, "$1 $2")),
    )
  );
}

export function boxKind(input: HTMLInputElement): BoxKind | null {
  // The fill side does not reach into shadow roots.
  if (input.getRootNode() !== document || !usable(input)) {
    return null;
  }
  // A see-through box is one only when the scanner takes it for the code.
  if (transparent(input)) {
    return codeRole(input) === "code" ? "code" : null;
  }
  const fresh = newPasswords();
  let username: HTMLInputElement | undefined;
  let password: HTMLInputElement | undefined;
  let passwords: HTMLInputElement[] = [];
  scanLoginForm(
    null,
    (name, field, all) => {
      username = name;
      password = field;
      passwords = all;
    },
    input,
  );
  if (input.type === "password") {
    if (fresh.includes(input)) {
      return "new-password";
    }
    // Left out there: masked, but not a password.
    if (!passwords.includes(input)) {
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
      fresh.some((el) => el.form !== null && el.form === password?.form);
    return username === input && !signup ? "login" : null;
  }
  if (role === "account" && ["text", "email", "tel"].includes(input.type)) {
    return submitLabels(input.form).some((text) => SAYS_NOT_LOGIN.test(text))
      ? null
      : "login";
  }
  return asksForLogin(input) ? "login" : null;
}
