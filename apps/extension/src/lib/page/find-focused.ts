// The box with the cursor, the fallback for boxes the other finders don't know.
// Writes nothing.

import { visible } from "./dom.ts";
import { notPasswordWhenFilling } from "./rules.ts";

/**
 * The focused element when it is a visible, enabled, editable text-like input
 * and no password field is visible.
 */
export function findFocusedBox(): HTMLInputElement | null {
  const win = document.defaultView ?? window;
  const el = document.activeElement;
  if (
    !(el instanceof win.HTMLInputElement) ||
    el.disabled ||
    el.readOnly ||
    !["text", "tel", "number", "email"].includes(el.type) ||
    !visible(el)
  ) {
    return null;
  }
  // A disabled or read-only password field counts here too.
  const passwordShown = Array.from(document.querySelectorAll("input")).some(
    (input) =>
      input.type === "password" &&
      !notPasswordWhenFilling(input) &&
      visible(input),
  );
  return passwordShown ? null : el;
}
