// Reads a login from the page at the moment it is submitted. It runs in the
// content script: nothing here sends, keeps or logs anything.

import { scanSignupForm } from "./fill.ts";

export interface Submitted {
  /** Empty when the page had none. */
  username: string;
  /** Empty on the first page of a two-page login. */
  password: string;
  /** The password field it was read from. */
  field: HTMLInputElement | null;
}

export function visible(el: Element): boolean {
  const win = el.ownerDocument.defaultView ?? window;
  for (let n: Element | null = el; n; n = n.parentElement) {
    if (
      n.hasAttribute("hidden") ||
      win.getComputedStyle(n).display === "none"
    ) {
      return false;
    }
  }
  const style = win.getComputedStyle(el);
  if (style.visibility === "hidden" || style.visibility === "collapse") {
    return false;
  }
  // happy-dom and other layout-less environments report a zero-size root.
  if (el.ownerDocument.documentElement.getBoundingClientRect().width > 0) {
    const rect = el.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) {
      return false;
    }
  }
  return true;
}

function inputs(): HTMLInputElement[] {
  return Array.from(document.querySelectorAll("input")).filter(
    (el) => !el.disabled && visible(el),
  );
}

/** Fields seen as password fields, which "show password" turns into text. */
const wasPassword = new WeakSet<HTMLInputElement>();

/** Notes which fields are password fields now. Their values are not read. */
export function rememberPasswords(): void {
  for (const el of document.querySelectorAll<HTMLInputElement>(
    'input[type="password"]',
  )) {
    wasPassword.add(el);
  }
}

/** Lower case, with camelCase split into words. */
function wordsOf(text: string): string {
  return text.replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase();
}

function autocompleteTokens(el: HTMLInputElement): string[] {
  return (el.getAttribute("autocomplete") ?? "").toLowerCase().split(/\s+/);
}

const CARD_NUMBER =
  /(?<![a-z])(?:(?:(?:credit|debit)[ _-]?)?card[ _-]?(?:number|num|no)|cc[ _-]?num(?:ber)?)(?![a-z])/;
const PAYMENT =
  /(?<![a-z])(?:cvv2?|cvc2?|csc|cvn|pin(?:[ _-]?code)?|(?:security|card)[ _-]?code|(?:card|cc)[ _-]?exp(?:iry|iration)?(?:[ _-]?(?:date|month|year))?)(?![a-z])/;

/** Whether the field's name or label has the words. Its value is not read. */
function isCalled(
  el: HTMLInputElement,
  pattern: RegExp,
  texts = [
    el.name,
    el.id,
    el.getAttribute("placeholder"),
    el.getAttribute("aria-label"),
    ...Array.from(el.labels ?? [], (label) => label.textContent),
  ],
): boolean {
  // These say it is a login field, whatever it is called.
  if (
    autocompleteTokens(el).some((t) =>
      ["current-password", "new-password", "username"].includes(t),
    )
  ) {
    return false;
  }
  return texts.some((text) => pattern.test(wordsOf(text ?? "")));
}

function isCardNumber(el: HTMLInputElement): boolean {
  return (
    autocompleteTokens(el).some((t) => t.startsWith("cc-")) ||
    isCalled(el, CARD_NUMBER)
  );
}

/** A card or PIN field, which is never part of a login. */
function isPayment(el: HTMLInputElement): boolean {
  return isCardNumber(el) || isCalled(el, PAYMENT);
}

/** A box for the letters of a picture, typed but never the account. */
function isCaptcha(el: HTMLInputElement): boolean {
  return isCalled(el, /captcha/);
}

/** A security answer. Names and ids decide, as when filling. */
function isAnswer(el: HTMLInputElement): boolean {
  const names = [el.name, el.id];
  // "passwordAnswer" and the like are passwords.
  return (
    isCalled(el, /answer/, names) && !isCalled(el, /password|passwd|pwd/, names)
  );
}

function isOneTimeCode(el: HTMLInputElement): boolean {
  const words = wordsOf(`${el.name} ${el.id}`);
  return (
    /one-time-code/i.test(el.getAttribute("autocomplete") ?? "") ||
    el.maxLength === 1 ||
    /(^|[^a-z])(otp|totp|mfa)([^a-z]|$)|2fa|one.?time|verification.?code/.test(
      words,
    )
  );
}

/** A password field, or a revealed one, whatever it holds. */
function isMasked(el: HTMLInputElement): boolean {
  return el.type === "password" || (el.type === "text" && wasPassword.has(el));
}

/** A password field, or a revealed one now showing as text. */
function isPassword(el: HTMLInputElement): boolean {
  // The autocomplete attribute alone does not count: sites put "new-password"
  // on ordinary text boxes to stop autofill.
  return isMasked(el) && !isOneTimeCode(el) && !isPayment(el) && !isAnswer(el);
}

/** A password field is on show, or the one submitted is, even as plain text. */
export function passwordOnShow(submitted: HTMLInputElement | null): boolean {
  if (submitted?.isConnected && visible(submitted)) {
    return true;
  }
  return Array.from(document.querySelectorAll("input")).some(
    (el) => isPassword(el) && visible(el),
  );
}

const nameLike = /user|login|e-?mail|phone|mobile|account|identifier/i;

function namesAccount(el: HTMLInputElement): boolean {
  return (
    /username|email|tel/i.test(el.getAttribute("autocomplete") ?? "") ||
    nameLike.test(el.name) ||
    nameLike.test(el.id)
  );
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * The account a password page already knows, kept in a box that is not shown.
 * Empty when there is none, or when the boxes disagree.
 */
function unseenAccount(form: HTMLFormElement | null): string {
  const marked = new Set<string>();
  const named = new Set<string>();
  for (const el of document.querySelectorAll("input")) {
    const value = el.value.trim();
    if (
      el.form !== form ||
      el.disabled ||
      !value ||
      !["text", "email", "tel", "hidden"].includes(el.type) ||
      (el.type !== "hidden" && visible(el)) ||
      wasPassword.has(el) ||
      isPayment(el) ||
      isOneTimeCode(el)
    ) {
      continue;
    }
    if (autocompleteTokens(el).includes("username")) {
      marked.add(value);
    } else if (
      (el.type === "text" || el.type === "email") &&
      (nameLike.test(el.name) || nameLike.test(el.id)) &&
      value.length <= 256 &&
      EMAIL.test(value)
    ) {
      named.add(value);
    }
  }
  const values = [...(marked.size > 0 ? marked : named)];
  return values.length === 1 ? values[0] : "";
}

/** The username field of a page that asks for it before the password. */
function identifierIn(
  all: HTMLInputElement[],
  form: HTMLFormElement | null,
): HTMLInputElement | undefined {
  if (all.some(isPassword)) {
    return undefined;
  }
  return all.find(
    (el) =>
      el.form === form &&
      ["text", "email", "tel"].includes(el.type) &&
      !isPayment(el) &&
      // "userAnswer" and the like name the account too, masked or shown.
      !isAnswer(el) &&
      (el.type === "email" || namesAccount(el)),
  );
}

/**
 * The login in one form, or in the fields outside any form (null). On sign-up
 * and change-password forms the new password is taken, never the current one.
 */
export function readSubmitted(form: HTMLFormElement | null): Submitted | null {
  const all = inputs();
  // A payment, not a login.
  if (all.some((el) => el.form === form && isCardNumber(el))) {
    return null;
  }
  const passwords = all.filter(isPassword);
  const fields = passwords.filter((el) => el.form === form);
  if (!fields.some((el) => el.value)) {
    const identifier = identifierIn(all, form);
    const username = identifier?.value.trim();
    return username ? { username, password: "", field: null } : null;
  }

  let found: HTMLInputElement[] = [];
  scanSignupForm(
    null,
    undefined,
    (targets) => {
      found = targets;
    },
    passwords,
  );
  const targets = found.filter((el) => fields.includes(el));
  let field: HTMLInputElement | undefined;
  if (targets.length > 0) {
    const filled = targets.filter((el) => el.value);
    // Password and confirm match; without a confirm field the new one is last.
    // With the last one empty, an earlier one may be the current password.
    const last = targets.at(-1);
    field =
      filled.find(
        (el) => filled.filter((o) => o.value === el.value).length > 1,
      ) ?? (last?.value ? last : undefined);
  } else if (fields.length === 1) {
    field = fields[0];
  }
  if (!field) {
    return null;
  }

  const first = fields[0];
  const before = all.filter(
    (el) =>
      el.form === form &&
      ["text", "email", "tel"].includes(el.type) &&
      !isPassword(el) &&
      !isPayment(el) &&
      !isOneTimeCode(el) &&
      !isCaptcha(el) &&
      !isAnswer(el) &&
      Boolean(
        first.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_PRECEDING,
      ),
  );
  const backwards = [...before].reverse();
  // What the person can see and typed wins over anything the page keeps unseen.
  const typed =
    backwards.find((el) => namesAccount(el) && el.value.trim()) ??
    backwards.find((el) => el.value.trim());
  const username = typed?.value.trim() || unseenAccount(form);
  return {
    username,
    password: field.value,
    field,
  };
}

const BUTTONS =
  'button, input[type="button"], input[type="submit"], input[type="image"], [role="button"]';

/** Buttons beside a password field that do not send it. */
const NOT_SENDING =
  /\b(show|hide|reveal|toggle|view|forgot|cancel|back|close|clear|generate|help)\b/i;

function formOf(el: Element): HTMLFormElement | null {
  return (el as HTMLButtonElement).form ?? el.closest("form");
}

function isSubmitButton(el: Element): boolean {
  const type: string = (el as HTMLInputElement).type;
  return (
    (el.tagName === "BUTTON" && type === "submit") ||
    (el.tagName === "INPUT" && (type === "submit" || type === "image"))
  );
}

/** The first button after a field, nearest first, that could send it. */
function buttonFor(field: HTMLInputElement): Element | null {
  for (let n = field.parentElement; n; n = n.parentElement) {
    for (const button of Array.from(n.querySelectorAll(BUTTONS))) {
      const label = [
        button.textContent,
        (button as HTMLInputElement).value,
        button.getAttribute("aria-label"),
        button.getAttribute("title"),
      ]
        .join(" ")
        .trim();
      if (
        field.compareDocumentPosition(button) &
          Node.DOCUMENT_POSITION_FOLLOWING &&
        formOf(button) === field.form &&
        label !== "" &&
        !button.hasAttribute("aria-pressed") &&
        !NOT_SENDING.test(label) &&
        visible(button)
      ) {
        return button;
      }
    }
  }
  return null;
}

/**
 * For a click: the form (null for none) it submits, or undefined when the
 * clicked thing is not a button that sends a login.
 */
export function submittedByClick(
  target: Element,
): HTMLFormElement | null | undefined {
  const button = target.closest(BUTTONS);
  if (!button) {
    return undefined;
  }
  const form = formOf(button);
  if (form) {
    if (isSubmitButton(button)) {
      return form;
    }
    // A form with a submit button of its own is sent by that one.
    if (Array.from(form.querySelectorAll(BUTTONS)).some(isSubmitButton)) {
      return undefined;
    }
  }
  const all = inputs();
  const field =
    all.filter((el) => isPassword(el) && el.form === form).at(-1) ??
    identifierIn(all, form);
  return field && buttonFor(field) === button ? form : undefined;
}

/** For Enter in a box: whether that sends a login. */
export function submittedByEnter(box: HTMLInputElement): boolean {
  // A masked answer is the last box of some logins: Enter there still sends.
  if (isPassword(box) || (isMasked(box) && isAnswer(box))) {
    return true;
  }
  // In a form, Enter submits it and the submit event is seen.
  return box.form === null && identifierIn(inputs(), null) === box;
}
