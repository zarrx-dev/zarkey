// Finds the new-password fields of a sign-up or new-password page and the
// username field before them. Writes nothing.

import {
  autocompleteOf,
  editableInputs,
  formButtons,
  labelsOf,
  precedes,
  SUBMIT_TYPES,
} from "./dom.ts";
import { usernameAmong } from "./find-login.ts";
import { notPasswordWhenFilling } from "./rules.ts";
import {
  CURRENT_PASSWORD_HINT,
  NEW_PASSWORD_HINT,
  SIGN_IN_BUTTON,
  SIGN_UP_BUTTON,
  SIGN_UP_PATH,
  saysCurrentPassword,
} from "./words.ts";

export interface Signup {
  /** The new-password fields, password and confirm; none on other pages. */
  targets: HTMLInputElement[];
  username: HTMLInputElement | undefined;
}

function markedNew(el: HTMLInputElement): boolean {
  return NEW_PASSWORD_HINT.test(autocompleteOf(el));
}

function markedCurrent(el: HTMLInputElement): boolean {
  if (markedNew(el)) {
    return false;
  }
  if (CURRENT_PASSWORD_HINT.test(autocompleteOf(el))) {
    return true;
  }
  const labelledBy = (el.getAttribute("aria-labelledby") ?? "")
    .split(/\s+/)
    .map((id) => document.getElementById(id)?.textContent ?? "");
  return [
    el.name,
    el.id,
    el.placeholder,
    el.getAttribute("aria-label") ?? "",
    ...labelsOf(el),
    ...labelledBy,
  ].some(saysCurrentPassword);
}

/** Only the form's own submit button and the page path count, never a link. */
function clearlySignup(form: HTMLFormElement | null): boolean {
  const labels = formButtons(form, SUBMIT_TYPES)
    .flatMap((el) => [
      el.textContent ?? "",
      el.value,
      el.getAttribute("aria-label") ?? "",
    ])
    .map((text) => text.replace(/\s+/g, " "));
  if (labels.some((text) => SIGN_IN_BUTTON.test(text))) {
    return false;
  }
  if (labels.some((text) => SIGN_UP_BUTTON.test(text))) {
    return true;
  }
  return window.location.pathname
    .split("/")
    .some((segment) => SIGN_UP_PATH.test(segment));
}

/**
 * A new password is a visible password field with autocomplete="new-password",
 * one of two or more in the same form, or a single unmarked one whose submit
 * button or page path says sign-up. `revealed` are password fields now showing
 * as text.
 */
export function findSignup(revealed: HTMLInputElement[] = []): Signup {
  const inputs = editableInputs();
  // Sets, as a page can hold very many boxes.
  const shownAsText = new Set(revealed);
  const passwords = inputs.filter(
    (el) =>
      (el.type === "password" || shownAsText.has(el)) &&
      !notPasswordWhenFilling(el),
  );

  const groups = new Map<HTMLFormElement | null, HTMLInputElement[]>();
  for (const el of passwords) {
    const group = groups.get(el.form);
    if (group) {
      group.push(el);
    } else {
      groups.set(el.form, [el]);
    }
  }
  const wanted = new Set<HTMLInputElement>();
  for (const [form, fields] of groups) {
    const current = new Set(fields.filter(markedCurrent));
    // Three or more with none named as current: the first one is the current.
    if (fields.length >= 3 && current.size === 0 && !markedNew(fields[0])) {
      current.add(fields[0]);
    }
    for (const el of fields) {
      if (
        !current.has(el) &&
        (markedNew(el) || fields.length >= 2 || clearlySignup(form))
      ) {
        wanted.add(el);
      }
    }
  }
  const targets = passwords.filter((el) => wanted.has(el));
  if (targets.length === 0) {
    return { targets, username: undefined };
  }

  const masked = new Set(passwords);
  const before = inputs.filter(
    (el) =>
      ["text", "email", "tel"].includes(el.type) &&
      !masked.has(el) &&
      precedes(el, targets[0]),
  );
  return { targets, username: usernameAmong(before) };
}
