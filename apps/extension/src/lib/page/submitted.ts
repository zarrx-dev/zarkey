// Reads a login from the page at the moment it is submitted. It runs in the
// content script: nothing here sends, keeps or logs anything.

import { autocompleteTokens, enabledInputs, precedes, visible } from "./dom.ts";
import { findSignup } from "./find-signup.ts";
import { look } from "./look.ts";
import {
  isAnswerWhenSaving,
  isCaptcha,
  isCardNumberWhenSaving,
  isOneTimeCodeWhenSaving,
  isPaymentWhenSaving,
  namesAccountByAttribute,
} from "./rules.ts";
import { ACCOUNT_NAME, EMAIL_ADDRESS, NOT_SENDING } from "./words.ts";

export interface Submitted {
  /** Empty when the page had none. */
  username: string;
  /** Empty on the first page of a two-page login. */
  password: string;
  /** The password field it was read from. */
  field: HTMLInputElement | null;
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

/** A password field, or a revealed one, whatever it holds. */
function isMasked(el: HTMLInputElement): boolean {
  return el.type === "password" || (el.type === "text" && wasPassword.has(el));
}

/** A password field, or a revealed one now showing as text. */
function isPassword(el: HTMLInputElement): boolean {
  // The autocomplete attribute alone does not count: sites put "new-password"
  // on ordinary text boxes to stop autofill.
  return (
    isMasked(el) &&
    !isOneTimeCodeWhenSaving(el) &&
    !isPaymentWhenSaving(el) &&
    !isAnswerWhenSaving(el)
  );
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
      isPaymentWhenSaving(el) ||
      isOneTimeCodeWhenSaving(el)
    ) {
      continue;
    }
    if (autocompleteTokens(el).includes("username")) {
      marked.add(value);
    } else if (
      (el.type === "text" || el.type === "email") &&
      (ACCOUNT_NAME.test(el.name) || ACCOUNT_NAME.test(el.id)) &&
      value.length <= 256 &&
      EMAIL_ADDRESS.test(value)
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
      !isPaymentWhenSaving(el) &&
      // "userAnswer" and the like name the account too, masked or shown.
      !isAnswerWhenSaving(el) &&
      (el.type === "email" || namesAccountByAttribute(el)),
  );
}

/**
 * The login in one form, or in the fields outside any form (null). On sign-up
 * and change-password forms the new password is taken, never the current one.
 */
export function readSubmitted(form: HTMLFormElement | null): Submitted | null {
  return look(() => readLogin(form));
}

function readLogin(form: HTMLFormElement | null): Submitted | null {
  const all = enabledInputs();
  // A payment, not a login.
  if (all.some((el) => el.form === form && isCardNumberWhenSaving(el))) {
    return null;
  }
  const passwords = all.filter(isPassword);
  const fields = passwords.filter((el) => el.form === form);
  if (!fields.some((el) => el.value)) {
    const identifier = identifierIn(all, form);
    const username = identifier?.value.trim();
    return username ? { username, password: "", field: null } : null;
  }

  const targets = findSignup(passwords).targets.filter((el) =>
    fields.includes(el),
  );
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
      !isPaymentWhenSaving(el) &&
      !isOneTimeCodeWhenSaving(el) &&
      !isCaptcha(el) &&
      !isAnswerWhenSaving(el) &&
      precedes(el, first),
  );
  const backwards = [...before].reverse();
  // What the person can see and typed wins over anything the page keeps unseen.
  const typed =
    backwards.find((el) => namesAccountByAttribute(el) && el.value.trim()) ??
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
  const all = enabledInputs();
  const field =
    all.filter((el) => isPassword(el) && el.form === form).at(-1) ??
    identifierIn(all, form);
  return field && buttonFor(field) === button ? form : undefined;
}

/** For Enter in a box: whether that sends a login. */
export function submittedByEnter(box: HTMLInputElement): boolean {
  // A masked answer is the last box of some logins: Enter there still sends.
  if (isPassword(box) || (isMasked(box) && isAnswerWhenSaving(box))) {
    return true;
  }
  // In a form, Enter submits it and the submit event is seen.
  return box.form === null && identifierIn(enabledInputs(), null) === box;
}
