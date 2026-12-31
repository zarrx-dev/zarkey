// Finds the password field of a login and the username field before it. Writes
// nothing.

import { editableInputs, precedes } from "./dom.ts";
import {
  marksUsername,
  namesAccountByProperty,
  notPasswordWhenFilling,
} from "./rules.ts";

export interface Login {
  username: HTMLInputElement | undefined;
  password: HTMLInputElement;
  /** Every password field that counts. */
  passwords: HTMLInputElement[];
}

/** Of the boxes before a password, the one for the account: nearest first. */
export function usernameAmong(
  before: HTMLInputElement[],
): HTMLInputElement | undefined {
  return (
    [...before].reverse().find(namesAccountByProperty) ??
    before[before.length - 1]
  );
}

/**
 * The password field is the first one, or that of the form with the cursor (or
 * with `box`).
 */
export function findLogin(box?: HTMLInputElement): Login | null {
  const inputs = editableInputs();
  const passwords = inputs.filter(
    (el) => el.type === "password" && !notPasswordWhenFilling(el),
  );
  // With two login forms on a page, the one being used is meant.
  const used = inputs.find(
    (el) => el === (box ?? document.activeElement),
  )?.form;
  const own = used ? passwords.find((el) => el.form === used) : undefined;
  const password = own ?? passwords[0];
  if (!password) {
    return null;
  }
  const before = inputs.filter(
    (el) =>
      (["text", "email", "tel"].includes(el.type) ||
        (el.type === "search" && marksUsername(el))) &&
      (!own || el.form === used) &&
      precedes(el, password),
  );
  return { username: usernameAmong(before), password, passwords };
}
