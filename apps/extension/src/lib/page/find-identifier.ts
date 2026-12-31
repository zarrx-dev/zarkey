// Finds the page that asks for the username or email first and the password on
// the next page. Writes nothing.

import { editableInputs } from "./dom.ts";
import {
  marksUsername,
  namesIdentifier,
  notPasswordWhenFilling,
} from "./rules.ts";
import { EMAIL_HINT, EMAIL_NAME } from "./words.ts";

export interface Identifier {
  field: HTMLInputElement;
  /** The field is an email field. */
  isEmail: boolean;
}

/** Of several such fields, the one with the cursor is taken. */
export function findIdentifier(): Identifier | null {
  const inputs = editableInputs();
  // Only a real password makes this the password page.
  if (
    inputs.some((el) => el.type === "password" && !notPasswordWhenFilling(el))
  ) {
    return null;
  }
  const matches = inputs.filter(
    (el) =>
      (el.type === "search" && marksUsername(el)) ||
      (["text", "email", "tel"].includes(el.type) && namesIdentifier(el)),
  );
  // A newsletter box above the sign-in box must not take the username.
  const field =
    matches.find((el) => el === document.activeElement) ?? matches[0];
  if (!field) {
    return null;
  }
  const isEmail =
    field.type === "email" ||
    EMAIL_HINT.test(field.autocomplete) ||
    EMAIL_NAME.test(`${field.name} ${field.id}`);
  return { field, isEmail };
}
