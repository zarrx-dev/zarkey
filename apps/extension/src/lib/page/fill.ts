// The scans the extension runs in a tab: each finds its boxes and, when given
// something to write, fills them. They reach the tab as page.js (page-scan.ts).

import { setValue } from "./dom.ts";
import { findCode, placeCode } from "./find-code.ts";
import { findFocusedBox } from "./find-focused.ts";
import { findIdentifier } from "./find-identifier.ts";
import { findLogin } from "./find-login.ts";
import { findSignup } from "./find-signup.ts";

export interface LoginScan {
  /** A visible password field exists. */
  hasPassword: boolean;
  usernameFilled: boolean;
  passwordFilled: boolean;
}

/**
 * With `fill` set to null it only looks for a visible password field. Otherwise
 * it also fills the username field before that password field and the password
 * field itself.
 */
export function scanLoginForm(
  fill: { username?: string; password: string } | null,
): LoginScan {
  const found = findLogin();
  if (!found) {
    return { hasPassword: false, usernameFilled: false, passwordFilled: false };
  }
  if (!fill) {
    return { hasPassword: true, usernameFilled: false, passwordFilled: false };
  }
  let usernameFilled = false;
  // An entry without a username must not clear what is already typed.
  if (found.username && fill.username) {
    setValue(found.username, fill.username);
    usernameFilled = true;
  }
  setValue(found.password, fill.password);
  return { hasPassword: true, usernameFilled, passwordFilled: true };
}

export interface SignupScan {
  /** The page is a sign-up or a new-password page. */
  isSignup: boolean;
  /** The username or email already typed on the page; empty when there is none. */
  username: string;
  /** The password was written into every new-password field. */
  passwordFilled: boolean;
  /** The username field was empty and got the username. */
  usernameFilled: boolean;
  /** With `known`: which of those the new-password field holds exactly, or -1. */
  held?: number;
}

/**
 * With `fill` set to null it only reports a sign-up or new-password page and the
 * username typed so far. Otherwise it also writes the password into every
 * new-password field (password and confirm), never into a current-password
 * field, and the username into the username field if that is empty. It never
 * returns the password.
 */
export function scanSignupForm(
  fill: { username: string; password: string } | null,
  known?: string[],
): SignupScan {
  const { targets, username: usernameField } = findSignup();
  if (targets.length === 0) {
    return {
      isSignup: false,
      username: "",
      passwordFilled: false,
      usernameFilled: false,
    };
  }
  const typed = usernameField?.value.trim() ?? "";
  if (!fill) {
    return {
      isSignup: true,
      username: typed,
      passwordFilled: false,
      usernameFilled: false,
      ...(known ? { held: known.indexOf(targets[0].value) } : {}),
    };
  }

  let usernameFilled = false;
  if (usernameField && typed === "" && fill.username) {
    setValue(usernameField, fill.username);
    usernameFilled = true;
  }
  for (const el of targets) {
    setValue(el, fill.password);
  }
  return {
    isSignup: true,
    username: typed,
    passwordFilled: true,
    usernameFilled,
  };
}

export interface IdentifierScan {
  /** A visible username or email field exists and no password field is shown. */
  isIdentifierPage: boolean;
  /** The username was written into the field. */
  filled: boolean;
  /** The field is an email field. */
  isEmail: boolean;
}

/**
 * With `username` set to null it only looks for the field of a page that asks
 * for the account first. Otherwise it also fills it.
 */
export function scanIdentifierForm(username: string | null): IdentifierScan {
  const found = findIdentifier();
  if (!found) {
    return { isIdentifierPage: false, filled: false, isEmail: false };
  }
  const { field, isEmail } = found;
  if (!username) {
    return { isIdentifierPage: true, filled: false, isEmail };
  }
  setValue(field, username);
  return { isIdentifierPage: true, filled: true, isEmail };
}

export interface FocusedBoxScan {
  /** The focused element is a visible, enabled, editable text-like input and no password field is visible. */
  isBox: boolean;
  /** The value was written into that box. */
  filled: boolean;
}

/**
 * With `value` set to null it only reports whether the element with the cursor
 * is a plain text-like box; otherwise it also writes the value into it.
 */
export function scanFocusedBox(value: string | null): FocusedBoxScan {
  const el = findFocusedBox();
  if (!el) {
    return { isBox: false, filled: false };
  }
  if (!value) {
    return { isBox: true, filled: false };
  }
  setValue(el, value);
  return { isBox: true, filled: true };
}

export interface CodeScan {
  /** A visible one-time-code field, or a row of one-character boxes, exists and no password field is shown. */
  isCodePage: boolean;
  /** The code was written into the field or the boxes. */
  filled: boolean;
  /** Set to "length" when it is a code page but the code did not fit the boxes. */
  reason?: "no-field" | "length";
}

/**
 * With `code` set to null it only looks for a one-time-code field. Otherwise it
 * also writes the code into that field, or one character per box when the page
 * uses a row of boxes. A masked box that asks for a password or a code takes the
 * code too.
 */
export function scanCodeForm(code: string | null): CodeScan {
  const { fields, passwordOrCode } = findCode();
  // A page with a password is no code page, but that one box takes the code.
  if (code !== null && passwordOrCode) {
    setValue(passwordOrCode, code);
    return { isCodePage: true, filled: true };
  }
  if (!fields) {
    return { isCodePage: false, filled: false };
  }
  if (code === null) {
    return { isCodePage: true, filled: false };
  }
  const place = placeCode(fields, code);
  if (!place) {
    return { isCodePage: true, filled: false, reason: "length" };
  }
  if ("whole" in place) {
    setValue(place.whole, code);
  } else {
    place.each.forEach((el, i) => {
      setValue(el, code[i], code[i]);
    });
  }
  return { isCodePage: true, filled: true };
}

/** What page.js offers the extension. */
export const scans = {
  scanLoginForm,
  scanSignupForm,
  scanIdentifierForm,
  scanFocusedBox,
  scanCodeForm,
};

export type Scans = typeof scans;
