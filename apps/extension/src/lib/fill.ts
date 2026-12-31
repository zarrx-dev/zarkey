export interface LoginScan {
  /** A visible password field exists. */
  hasPassword: boolean;
  usernameFilled: boolean;
  passwordFilled: boolean;
}

/**
 * Runs inside the page through `chrome.scripting.executeScript`, so it must
 * not use anything from outside its own body. With `fill` set to null it only
 * looks for a visible password field. Otherwise it also fills the username
 * field before that password field and the password field itself. The password
 * field is the first one, or that of the form with the cursor (or with `box`).
 * The content script, which calls it directly, passes `onFields` to get those
 * two fields and every password field that counts.
 */
export function scanLoginForm(
  fill: { username?: string; password: string } | null,
  onFields?: (
    username: HTMLInputElement | undefined,
    password: HTMLInputElement,
    passwords: HTMLInputElement[],
  ) => void,
  box?: HTMLInputElement,
): LoginScan {
  const doc = document;
  const win = doc.defaultView ?? window;
  // happy-dom and other layout-less environments report a zero-size root.
  const hasLayout = doc.documentElement.getBoundingClientRect().width > 0;

  function visible(el: Element): boolean {
    for (let n: Element | null = el; n; n = n.parentElement) {
      if (n.hasAttribute("hidden")) {
        return false;
      }
      if (win.getComputedStyle(n).display === "none") {
        return false;
      }
    }
    const style = win.getComputedStyle(el);
    if (style.visibility === "hidden" || style.visibility === "collapse") {
      return false;
    }
    if (hasLayout) {
      const rect = el.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) {
        return false;
      }
    }
    return true;
  }

  // Card codes, one digit of a PIN and the like are masked but not passwords.
  function notPassword(el: HTMLInputElement): boolean {
    const hints = (el.getAttribute("autocomplete") ?? "").toLowerCase();
    const names = `${el.name} ${el.id}`
      .replace(/([a-z])([A-Z])|([A-Z])([A-Z][a-z])/g, "$1$3 $2$4")
      .toLowerCase();
    return (
      hints.split(/\s+/).some((t) => t.startsWith("cc-")) ||
      el.maxLength === 1 ||
      /(?<![a-z])(cvv2?|cvc2?|csc|cvn|ccv|ssn|tin|card[ _-]?(security[ _-]?)?(code|number|num|no))(?![a-z])/.test(
        names,
      ) ||
      (/answer/.test(names) && !/password|passwd|pwd/.test(names))
    );
  }

  const inputs = Array.from(doc.querySelectorAll("input")).filter(
    (el) => !el.disabled && !el.readOnly && visible(el),
  );
  const passwords = inputs.filter(
    (el) => el.type === "password" && !notPassword(el),
  );
  // With two login forms on a page, the one being used is meant.
  const used = inputs.find((el) => el === (box ?? doc.activeElement))?.form;
  const own = used ? passwords.find((el) => el.form === used) : undefined;
  const password = own ?? passwords[0];
  if (!password) {
    return { hasPassword: false, usernameFilled: false, passwordFilled: false };
  }
  const before = inputs.filter(
    (el) =>
      (["text", "email", "tel"].includes(el.type) ||
        // Some sign-in pages make the username box a search box.
        (el.type === "search" &&
          /(^|\s)username(\s|$)/i.test(
            el.getAttribute("autocomplete") ?? "",
          ))) &&
      (!own || el.form === used) &&
      Boolean(
        password.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_PRECEDING,
      ),
  );
  const nameLike = /user|login|e-?mail|phone|mobile|account|identifier/i;
  const usernameField =
    [...before]
      .reverse()
      .find(
        (el) =>
          /username|email|tel/i.test(el.autocomplete) ||
          nameLike.test(el.name) ||
          nameLike.test(el.id),
      ) ?? before[before.length - 1];
  onFields?.(usernameField, password, passwords);
  if (!fill) {
    return { hasPassword: true, usernameFilled: false, passwordFilled: false };
  }

  function setValue(el: HTMLInputElement, value: string): void {
    // The native setter skips any value tracker a framework put on the element.
    const setter = Object.getOwnPropertyDescriptor(
      win.HTMLInputElement.prototype,
      "value",
    )?.set;
    el.focus();
    if (setter) {
      setter.call(el, value);
    } else {
      el.value = value;
    }
    el.dispatchEvent(new win.Event("input", { bubbles: true }));
    el.dispatchEvent(new win.Event("change", { bubbles: true }));
  }

  let usernameFilled = false;
  // An entry without a username must not clear what is already typed.
  if (usernameField && fill.username) {
    setValue(usernameField, fill.username);
    usernameFilled = true;
  }
  setValue(password, fill.password);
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
 * Runs inside the page through `chrome.scripting.executeScript`, so it must
 * not use anything from outside its own body. Finds a sign-up or new-password
 * page: a visible password field with autocomplete="new-password", two or more
 * visible password fields in the same form, or a single unmarked one whose
 * submit button or page path says sign-up. With `fill` set to null it only
 * reports that and the username typed so far. Otherwise it also writes the
 * password into every new-password field (password and confirm), never into a
 * current-password field, and the username into the username field if that is
 * empty. It never returns the password. The content script, which calls it
 * directly, passes `onFields` to get those new-password fields, and in
 * `revealed` the password fields now showing as text.
 */
export function scanSignupForm(
  fill: { username: string; password: string } | null,
  known?: string[],
  onFields?: (newPasswords: HTMLInputElement[]) => void,
  revealed: HTMLInputElement[] = [],
): SignupScan {
  const doc = document;
  const win = doc.defaultView ?? window;
  const hasLayout = doc.documentElement.getBoundingClientRect().width > 0;

  function visible(el: Element): boolean {
    for (let n: Element | null = el; n; n = n.parentElement) {
      if (n.hasAttribute("hidden")) {
        return false;
      }
      if (win.getComputedStyle(n).display === "none") {
        return false;
      }
    }
    const style = win.getComputedStyle(el);
    if (style.visibility === "hidden" || style.visibility === "collapse") {
      return false;
    }
    if (hasLayout) {
      const rect = el.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) {
        return false;
      }
    }
    return true;
  }

  function setValue(el: HTMLInputElement, value: string): void {
    const setter = Object.getOwnPropertyDescriptor(
      win.HTMLInputElement.prototype,
      "value",
    )?.set;
    el.focus();
    if (setter) {
      setter.call(el, value);
    } else {
      el.value = value;
    }
    el.dispatchEvent(new win.Event("input", { bubbles: true }));
    el.dispatchEvent(new win.Event("change", { bubbles: true }));
  }

  const none: SignupScan = {
    isSignup: false,
    username: "",
    passwordFilled: false,
    usernameFilled: false,
  };
  const inputs = Array.from(doc.querySelectorAll("input")).filter(
    (el) => !el.disabled && !el.readOnly && visible(el),
  );
  // Card codes, one digit of a PIN and the like are masked but not passwords.
  function notPassword(el: HTMLInputElement): boolean {
    const hints = (el.getAttribute("autocomplete") ?? "").toLowerCase();
    const names = `${el.name} ${el.id}`
      .replace(/([a-z])([A-Z])|([A-Z])([A-Z][a-z])/g, "$1$3 $2$4")
      .toLowerCase();
    return (
      hints.split(/\s+/).some((t) => t.startsWith("cc-")) ||
      el.maxLength === 1 ||
      /(?<![a-z])(cvv2?|cvc2?|csc|cvn|ccv|ssn|tin|card[ _-]?(security[ _-]?)?(code|number|num|no))(?![a-z])/.test(
        names,
      ) ||
      (/answer/.test(names) && !/password|passwd|pwd/.test(names))
    );
  }
  const passwords = inputs.filter(
    (el) =>
      (el.type === "password" || revealed.includes(el)) && !notPassword(el),
  );

  // The attribute is read as written: not every engine reflects the property.
  function hint(el: HTMLInputElement): string {
    return el.getAttribute("autocomplete") ?? "";
  }
  function markedNew(el: HTMLInputElement): boolean {
    return /new-password/i.test(hint(el));
  }

  // "Current password", "old_pwd", "existingPassword", "password (current)".
  function saysCurrent(text: string): boolean {
    const words = text
      .replace(/([a-z])([A-Z])/g, "$1 $2")
      .toLowerCase()
      .replace(/[^a-z]+/g, " ");
    const match =
      /(current|existing|\bold) ?(account |login )?(password|passwd|passcode|pass|pwd|pw)|(password|passwd|passcode|pass|pwd|pw) ?(current|existing|old\b)/.exec(
        words,
      );
    // "New password, not your current password" is the new field.
    return match !== null && !/\bnew\b/.test(words.slice(0, match.index));
  }

  function markedCurrent(el: HTMLInputElement): boolean {
    if (markedNew(el)) {
      return false;
    }
    if (/current-password/i.test(hint(el))) {
      return true;
    }
    const labelledBy = (el.getAttribute("aria-labelledby") ?? "")
      .split(/\s+/)
      .map((id) => doc.getElementById(id)?.textContent ?? "");
    return [
      el.name,
      el.id,
      el.placeholder,
      el.getAttribute("aria-label") ?? "",
      ...Array.from(el.labels ?? [], (label) => label.textContent ?? ""),
      ...labelledBy,
    ].some(saysCurrent);
  }

  // Only the form's own submit button and the page path count, never a link.
  function clearlySignup(form: HTMLFormElement | null): boolean {
    const labels = Array.from(
      doc.querySelectorAll<HTMLButtonElement | HTMLInputElement>(
        "button, input",
      ),
    )
      .filter(
        (el) =>
          form !== null &&
          el.form === form &&
          el.type === "submit" &&
          visible(el),
      )
      .flatMap((el) => [
        el.textContent ?? "",
        el.value,
        el.getAttribute("aria-label") ?? "",
      ])
      .map((text) => text.replace(/\s+/g, " "));
    if (labels.some((text) => /\b(sign ?-?in|log ?-?in)\b/i.test(text))) {
      return false;
    }
    const signupText =
      /\b(sign ?-?up|register|create (my |an |your )?account|get started|join)\b/i;
    if (labels.some((text) => signupText.test(text))) {
      return true;
    }
    return win.location.pathname
      .split("/")
      .some((segment) =>
        /^(sign[-_]?up|register|registration|create[-_]account|join)(\.\w+)?$/i.test(
          segment,
        ),
      );
  }

  const groups = new Map<HTMLFormElement | null, HTMLInputElement[]>();
  for (const el of passwords) {
    groups.set(el.form, [...(groups.get(el.form) ?? []), el]);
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
  onFields?.(targets);
  if (targets.length === 0) {
    return none;
  }

  const first = targets[0];
  const before = inputs.filter(
    (el) =>
      ["text", "email", "tel"].includes(el.type) &&
      !passwords.includes(el) &&
      Boolean(
        first.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_PRECEDING,
      ),
  );
  const nameLike = /user|login|e-?mail|phone|mobile|account|identifier/i;
  const usernameField =
    [...before]
      .reverse()
      .find(
        (el) =>
          /username|email|tel/i.test(el.autocomplete) ||
          nameLike.test(el.name) ||
          nameLike.test(el.id),
      ) ?? before[before.length - 1];
  const typed = usernameField?.value.trim() ?? "";
  if (!fill) {
    return {
      isSignup: true,
      username: typed,
      passwordFilled: false,
      usernameFilled: false,
      ...(known ? { held: known.indexOf(first.value) } : {}),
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
 * Runs inside the page through `chrome.scripting.executeScript`, so it must
 * not use anything from outside its own body. Finds the page that asks for the
 * username or email first and the password on the next page. With `username`
 * set to null it only looks for that field. Otherwise it also fills it. Of
 * several such fields, the one with the cursor is taken.
 */
export function scanIdentifierForm(username: string | null): IdentifierScan {
  const doc = document;
  const win = doc.defaultView ?? window;
  const hasLayout = doc.documentElement.getBoundingClientRect().width > 0;

  function visible(el: Element): boolean {
    for (let n: Element | null = el; n; n = n.parentElement) {
      if (n.hasAttribute("hidden")) {
        return false;
      }
      if (win.getComputedStyle(n).display === "none") {
        return false;
      }
    }
    const style = win.getComputedStyle(el);
    if (style.visibility === "hidden" || style.visibility === "collapse") {
      return false;
    }
    if (hasLayout) {
      const rect = el.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) {
        return false;
      }
    }
    return true;
  }

  const none: IdentifierScan = {
    isIdentifierPage: false,
    filled: false,
    isEmail: false,
  };
  const inputs = Array.from(doc.querySelectorAll("input")).filter(
    (el) => !el.disabled && !el.readOnly && visible(el),
  );
  // Card codes, one digit of a PIN and the like are masked but not passwords.
  function notPassword(el: HTMLInputElement): boolean {
    const hints = (el.getAttribute("autocomplete") ?? "").toLowerCase();
    const names = `${el.name} ${el.id}`
      .replace(/([a-z])([A-Z])|([A-Z])([A-Z][a-z])/g, "$1$3 $2$4")
      .toLowerCase();
    return (
      hints.split(/\s+/).some((t) => t.startsWith("cc-")) ||
      el.maxLength === 1 ||
      /(?<![a-z])(cvv2?|cvc2?|csc|cvn|ccv|ssn|tin|card[ _-]?(security[ _-]?)?(code|number|num|no))(?![a-z])/.test(
        names,
      ) ||
      (/answer/.test(names) && !/password|passwd|pwd/.test(names))
    );
  }
  // Only a real password makes this the password page.
  if (inputs.some((el) => el.type === "password" && !notPassword(el))) {
    return none;
  }
  const nameLike = /user|login|e-?mail|phone|mobile|account|identifier/i;
  const matches = inputs.filter(
    (el) =>
      // Some sign-in pages make the username box a search box.
      (el.type === "search" &&
        /(^|\s)username(\s|$)/i.test(el.getAttribute("autocomplete") ?? "")) ||
      (["text", "email", "tel"].includes(el.type) &&
        (el.type === "email" ||
          /username|email/i.test(el.autocomplete) ||
          // Read as written: the property can drop "webauthn".
          /webauthn/i.test(el.getAttribute("autocomplete") ?? "") ||
          nameLike.test(el.name) ||
          nameLike.test(el.id))),
  );
  // A newsletter box above the sign-in box must not take the username.
  const field = matches.find((el) => el === doc.activeElement) ?? matches[0];
  if (!field) {
    return none;
  }
  const isEmail =
    field.type === "email" ||
    /email/i.test(field.autocomplete) ||
    /e-?mail/i.test(`${field.name} ${field.id}`);
  if (!username) {
    return { isIdentifierPage: true, filled: false, isEmail };
  }
  const setter = Object.getOwnPropertyDescriptor(
    win.HTMLInputElement.prototype,
    "value",
  )?.set;
  field.focus();
  if (setter) {
    setter.call(field, username);
  } else {
    field.value = username;
  }
  field.dispatchEvent(new win.Event("input", { bubbles: true }));
  field.dispatchEvent(new win.Event("change", { bubbles: true }));
  return { isIdentifierPage: true, filled: true, isEmail };
}

export interface FocusedBoxScan {
  /** The focused element is a visible, enabled, editable text-like input and no password field is visible. */
  isBox: boolean;
  /** The value was written into that box. */
  filled: boolean;
}

/**
 * Runs inside the page through `chrome.scripting.executeScript`, so it must
 * not use anything from outside its own body. Looks at the element that has
 * the cursor (document.activeElement). With `value` set to null it only
 * reports whether that is a plain text-like box; otherwise it also writes the
 * value into it. It is the fallback for boxes the other scanners don't know.
 */
export function scanFocusedBox(value: string | null): FocusedBoxScan {
  const doc = document;
  const win = doc.defaultView ?? window;
  const hasLayout = doc.documentElement.getBoundingClientRect().width > 0;

  function visible(el: Element): boolean {
    for (let n: Element | null = el; n; n = n.parentElement) {
      if (n.hasAttribute("hidden")) {
        return false;
      }
      if (win.getComputedStyle(n).display === "none") {
        return false;
      }
    }
    const style = win.getComputedStyle(el);
    if (style.visibility === "hidden" || style.visibility === "collapse") {
      return false;
    }
    if (hasLayout) {
      const rect = el.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) {
        return false;
      }
    }
    return true;
  }

  const none: FocusedBoxScan = { isBox: false, filled: false };
  const el = doc.activeElement;
  if (
    !(el instanceof win.HTMLInputElement) ||
    el.disabled ||
    el.readOnly ||
    !["text", "tel", "number", "email"].includes(el.type) ||
    !visible(el)
  ) {
    return none;
  }
  // Card codes, one digit of a PIN and the like are masked but not passwords.
  function notPassword(el: HTMLInputElement): boolean {
    const hints = (el.getAttribute("autocomplete") ?? "").toLowerCase();
    const names = `${el.name} ${el.id}`
      .replace(/([a-z])([A-Z])|([A-Z])([A-Z][a-z])/g, "$1$3 $2$4")
      .toLowerCase();
    return (
      hints.split(/\s+/).some((t) => t.startsWith("cc-")) ||
      el.maxLength === 1 ||
      /(?<![a-z])(cvv2?|cvc2?|csc|cvn|ccv|ssn|tin|card[ _-]?(security[ _-]?)?(code|number|num|no))(?![a-z])/.test(
        names,
      ) ||
      (/answer/.test(names) && !/password|passwd|pwd/.test(names))
    );
  }
  const passwordShown = Array.from(doc.querySelectorAll("input")).some(
    (input) =>
      input.type === "password" && !notPassword(input) && visible(input),
  );
  if (passwordShown) {
    return none;
  }
  if (!value) {
    return { isBox: true, filled: false };
  }
  const setter = Object.getOwnPropertyDescriptor(
    win.HTMLInputElement.prototype,
    "value",
  )?.set;
  el.focus();
  if (setter) {
    setter.call(el, value);
  } else {
    el.value = value;
  }
  el.dispatchEvent(new win.Event("input", { bubbles: true }));
  el.dispatchEvent(new win.Event("change", { bubbles: true }));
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
 * Runs inside the page through `chrome.scripting.executeScript`, so it must
 * not use anything from outside its own body. With `code` set to null it only
 * looks for a one-time-code field. Otherwise it also writes the code into that
 * field, or one character per box when the page uses a row of boxes. A masked
 * box that asks for a password or a code takes the code too. The content
 * script, which calls it directly, passes `found`: `fields` (with `code` null)
 * gets the code field or boxes, `loginBoxes` the boxes that ask for an email or
 * mobile number to send a code to, and `passwordOrCode` that masked box.
 */
export function scanCodeForm(
  code: string | null,
  found?: {
    fields?: (fields: HTMLInputElement[]) => void;
    loginBoxes?: (boxes: HTMLInputElement[]) => void;
    passwordOrCode?: (box: HTMLInputElement) => void;
  },
): CodeScan {
  const doc = document;
  const win = doc.defaultView ?? window;
  const hasLayout = doc.documentElement.getBoundingClientRect().width > 0;

  function transparent(el: Element): boolean {
    const { opacity } = win.getComputedStyle(el);
    return opacity !== "" && Number.parseFloat(opacity) === 0;
  }

  /** `clear` lets the element itself, not what is around it, be opacity 0. */
  function visible(el: Element, clear = false): boolean {
    for (let n: Element | null = el; n; n = n.parentElement) {
      if (n.hasAttribute("hidden")) {
        return false;
      }
      if (n.getAttribute("aria-hidden") === "true") {
        return false;
      }
      if (win.getComputedStyle(n).display === "none") {
        return false;
      }
      if (!(clear && n === el) && transparent(n)) {
        return false;
      }
    }
    const style = win.getComputedStyle(el);
    if (style.visibility === "hidden" || style.visibility === "collapse") {
      return false;
    }
    const clip = style.getPropertyValue("clip").replace(/\s+/g, "");
    const clipPath = style.getPropertyValue("clip-path").replace(/\s+/g, "");
    if (
      /^rect\(0(px)?,?0(px)?,?0(px)?,?0(px)?\)$/.test(clip) ||
      /^inset\(50%\)$/.test(clipPath)
    ) {
      return false;
    }
    if (hasLayout) {
      const rect = el.getBoundingClientRect();
      if (rect.width < 8 || rect.height < 8) {
        return false;
      }
    }
    return true;
  }

  function setValue(el: HTMLInputElement, value: string, key?: string): void {
    const setter = Object.getOwnPropertyDescriptor(
      win.HTMLInputElement.prototype,
      "value",
    )?.set;
    el.focus();
    if (key !== undefined) {
      el.dispatchEvent(
        new win.KeyboardEvent("keydown", { key, bubbles: true }),
      );
    }
    if (setter) {
      setter.call(el, value);
    } else {
      el.value = value;
    }
    el.dispatchEvent(new win.Event("input", { bubbles: true }));
    el.dispatchEvent(new win.Event("change", { bubbles: true }));
    if (key !== undefined) {
      el.dispatchEvent(new win.KeyboardEvent("keyup", { key, bubbles: true }));
    }
  }

  const none: CodeScan = { isCodePage: false, filled: false };
  const inputs = Array.from(doc.querySelectorAll("input")).filter(
    (el) => !el.disabled && !el.readOnly && visible(el),
  );

  /** A box's text as plain words, for the wording rules. */
  function cleaned(text: string): string {
    return (
      text
        // A web page controls these texts, and the wording of a box is at its start.
        .trimStart()
        .slice(0, 200)
        .toLowerCase()
        // "One-time password" is a code, not a password.
        .replace(
          /one[^a-z0-9/]*time[^a-z0-9/]*(password|passwd|pwd|passcode)/g,
          " otp ",
        )
        .replace(/\be[-_ ]mail/g, "email")
        .replace(/\//g, " or ")
        .replace(/[^a-z0-9]+/g, " ")
        .trim()
    );
  }

  /** "Password or ...", "... or your password". Takes cleaned text. */
  function offersPassword(said: string): boolean {
    return /\b(password|passwd|passphrase|pwd) or\b|\bor (your |a |an |the |login |account ){0,3}(password|passwd|passphrase|pwd)\b/.test(
      said,
    );
  }

  // The same rule as the username half of CodeWording.asks in the Android app:
  // "enter mobile number to get OTP" asks for the number, not for the code.
  function asksForAccount(text: string): boolean {
    const said = cleaned(text);
    // "Password or OTP" is not such a box.
    if (offersPassword(said)) {
      return false;
    }
    // What follows the thing to type when a code is only the reason for typing it.
    const toCome =
      /\b(to (get|receive|send|log ?in|sign ?in)|for (a |an |the |your )?(otp|one time|verification)|we (will |ll |shall )?(send|text|email|sms)|((a|an) )?(one time |verification )?(otp|code) will be sent)\b/.exec(
        said,
      );
    if (!toCome) {
      return false;
    }
    const before = said.slice(0, toCome.index);
    if (/otp|code|2fa/.test(before)) {
      return false;
    }
    const first = before
      .split(" ")
      .find(
        (word) =>
          !/^(enter|type|input|your|the|a|an|please|registered|valid|digit|\d*)$/.test(
            word,
          ),
      );
    return /user|login|mail|account|identifier|phone|mobile/.test(first ?? "");
  }
  const loginBoxes = inputs.filter(
    (el) =>
      !/one-time-code/i.test(el.autocomplete) &&
      [el.placeholder, ...labelTexts(el)].some(asksForAccount),
  );
  found?.loginBoxes?.(loginBoxes);

  const combined = inputs.filter(
    (el) =>
      el.type === "password" &&
      !/new-password/i.test(el.getAttribute("autocomplete") ?? "") &&
      [el.placeholder, ...labelTexts(el)].some((text) => {
        const said = cleaned(text);
        return (
          offersPassword(said) && /\b(otps?|codes?|2fa|one ?time)\b/.test(said)
        );
      }),
  );
  // With two of them, which one is meant is not known.
  const passwordOrCode = combined.length === 1 ? combined[0] : undefined;
  if (passwordOrCode) {
    found?.passwordOrCode?.(passwordOrCode);
  }

  if (inputs.some((el) => el.type === "password")) {
    // A page with a password is no code page, but that one box takes the code.
    if (code !== null && passwordOrCode) {
      setValue(passwordOrCode, code);
      return { isCodePage: true, filled: true };
    }
    return none;
  }
  const typeable = inputs.filter((el) =>
    ["text", "tel", "number", ""].includes(el.getAttribute("type") ?? ""),
  );

  function labelTexts(el: HTMLInputElement): string[] {
    const parts = [el.getAttribute("aria-label") ?? ""];
    for (const label of Array.from(el.labels ?? [])) {
      parts.push(label.textContent ?? "");
    }
    if (el.id) {
      for (const label of Array.from(
        doc.querySelectorAll(`label[for="${el.id.replace(/"/g, '\\"')}"]`),
      )) {
        parts.push(label.textContent ?? "");
      }
    }
    return parts;
  }
  function labelText(el: HTMLInputElement): string {
    return labelTexts(el).join(" ");
  }

  /** Lower case words, with camelCase split. */
  function words(text: string): string {
    return text
      .replace(/([a-z])([A-Z])/g, "$1 $2")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, " ");
  }
  function hintTokens(el: Element): string[] {
    return (el.getAttribute("autocomplete") ?? "").toLowerCase().split(/\s+/);
  }
  function cardHint(el: Element): boolean {
    return hintTokens(el).some((t) => t.startsWith("cc-"));
  }
  /** A card's security code is typed like a one-time code but is not one. */
  function isCardCode(el: HTMLInputElement): boolean {
    if (hintTokens(el).includes("one-time-code")) {
      return false;
    }
    const said = words(
      `${el.name} ${el.id} ${el.placeholder} ${labelText(el)}`,
    );
    if (
      cardHint(el) ||
      /cvv|cvc|ccv|cvn|(?<![a-z])(csc(?![a-z])|((credit|debit|cc) ?)?card)/.test(
        said,
      )
    ) {
      return true;
    }
    // Many sites call a one-time code a security code too.
    return (
      /security ?code/.test(said) &&
      Array.from((el.form ?? doc).querySelectorAll("input")).some(
        (other) =>
          other !== el &&
          other.type !== "hidden" &&
          (cardHint(other) ||
            /card ?(number|num|no(?![a-z]))|cc ?num/.test(
              words(`${other.name} ${other.id}`),
            )),
      )
    );
  }
  const codeable = typeable.filter((el) => !isCardCode(el));
  const hint = /otp|code|2fa|totp|verif|authenticat/i;
  const notCode = /zip|postal|post-?code|promo|coupon|voucher|discount|gift/i;

  /** Whether no other box to type into is around these. */
  function alone(fields: HTMLInputElement[]): boolean {
    let root: Element | null = fields[0].parentElement;
    while (root && !fields.every((b) => root?.contains(b))) {
      root = root.parentElement;
    }
    const scope = fields[0].closest("form") ?? root;
    return (
      root !== null &&
      !typeable.some((el) => !fields.includes(el) && scope?.contains(el))
    );
  }

  /** Boxes named alike and numbered in turn: otpCode-0, otpCode-1, ... */
  function numbered(): HTMLInputElement[] | undefined {
    for (const attribute of ["name", "id"]) {
      const groups = new Map<
        string,
        { el: HTMLInputElement; index: number }[]
      >();
      for (const el of codeable) {
        const match = /^(.*?)[-_.]?\[?(\d+)\]?$/.exec(
          el.getAttribute(attribute) ?? "",
        );
        if (match && hint.test(match[1]) && !notCode.test(match[1])) {
          const group = groups.get(match[1]) ?? [];
          group.push({ el, index: Number(match[2]) });
          groups.set(match[1], group);
        }
      }
      for (const group of groups.values()) {
        const fields = group.map((m) => m.el);
        if (
          group.length >= 4 &&
          group.length <= 10 &&
          group.every((m, i) => m.index === group[0].index + i) &&
          alone(fields)
        ) {
          return fields;
        }
      }
    }
    return undefined;
  }

  function finish(fields: HTMLInputElement[]): CodeScan {
    if (code === null) {
      found?.fields?.(fields);
      return { isCodePage: true, filled: false };
    }
    if (fields.length === 1) {
      setValue(fields[0], code);
      return { isCodePage: true, filled: true };
    }
    if (code.length === fields.length) {
      fields.forEach((el, i) => {
        setValue(el, code[i], code[i]);
      });
      return { isCodePage: true, filled: true };
    }
    // Counts differ: look for a consecutive run of equally sized boxes of the
    // right length.
    if (hasLayout) {
      const sizes = fields.map((el) => el.getBoundingClientRect());
      let i = 0;
      while (i < fields.length) {
        let j = i;
        while (
          j + 1 < fields.length &&
          Math.abs(sizes[j + 1].width - sizes[i].width) <= 2 &&
          Math.abs(sizes[j + 1].height - sizes[i].height) <= 2
        ) {
          j += 1;
        }
        if (j - i + 1 === code.length) {
          fields.slice(i, j + 1).forEach((el, k) => {
            setValue(el, code[k], code[k]);
          });
          return { isCodePage: true, filled: true };
        }
        i = j + 1;
      }
    }
    // Paste path: the first box takes the whole code and the widget spreads it.
    const first = fields[0];
    if (
      /one-time-code/i.test(first.autocomplete) &&
      (first.maxLength < 0 || first.maxLength >= code.length)
    ) {
      setValue(first, code);
      return { isCodePage: true, filled: true };
    }
    return { isCodePage: true, filled: false, reason: "length" };
  }

  // A row of one-character boxes, with nothing else to type into around them.
  const boxes = codeable.filter((el) => el.maxLength === 1);
  if (boxes.length >= 4 && boxes.length <= 10) {
    let root: Element | null = boxes[0].parentElement;
    while (root && !boxes.every((b) => root?.contains(b))) {
      root = root.parentElement;
    }
    const others = typeable.filter(
      (el) => !boxes.includes(el) && root?.contains(el),
    );
    if (root && others.length === 0) {
      return finish(boxes);
    }
  }

  const oneTime = codeable.filter((el) =>
    /one-time-code/i.test(el.autocomplete),
  );
  if (oneTime.length === 1) {
    return finish(oneTime);
  }
  // Every box of a split row carries the one-time-code hint.
  if (oneTime.length >= 4 && oneTime.length <= 10) {
    return finish(oneTime);
  }
  // Some sites draw the digits themselves and lay one see-through input over
  // them. It must be big enough to be that, not a hidden decoy.
  if (oneTime.length === 0) {
    const overlays = Array.from(doc.querySelectorAll("input")).filter((el) => {
      if (
        el.disabled ||
        el.readOnly ||
        !["text", "tel", "number", ""].includes(
          el.getAttribute("type") ?? "",
        ) ||
        !/one-time-code/i.test(el.autocomplete) ||
        !transparent(el) ||
        !visible(el, true)
      ) {
        return false;
      }
      const rect = el.getBoundingClientRect();
      return !hasLayout || (rect.width >= 120 && rect.height >= 24);
    });
    if (overlays.length === 1) {
      return finish(overlays);
    }
  }
  const series = numbered();
  if (series) {
    return finish(series);
  }

  // A row of equally sized small boxes on one line, whatever their maxlength.
  if (hasLayout) {
    const cardLike = /^cc-|card|expir|cvv|cvc|zip|postal|phone|street|address/i;
    const metrics = typeable.map((el) => {
      const r = el.getBoundingClientRect();
      return { el, w: r.width, h: r.height, cy: r.top + r.height / 2 };
    });
    let i = 0;
    while (i < metrics.length) {
      const first = metrics[i];
      let j = i;
      if (first.w <= 72) {
        while (
          j + 1 < metrics.length &&
          metrics[j + 1].w <= 72 &&
          Math.abs(metrics[j + 1].cy - first.cy) <= 6 &&
          Math.abs(metrics[j + 1].h - first.h) <= 6
        ) {
          j += 1;
        }
      }
      const row = metrics.slice(i, j + 1).map((m) => m.el);
      i = j + 1;
      if (row.length < 4 || row.length > 10) {
        continue;
      }
      let root: Element | null = row[0].parentElement;
      while (root && !row.every((b) => root?.contains(b))) {
        root = root.parentElement;
      }
      const scope = row[0].closest("form") ?? root;
      const others = typeable.filter(
        (el) => !row.includes(el) && scope?.contains(el),
      );
      const text = row
        .map((el) => `${el.autocomplete} ${el.name} ${el.id}`)
        .join(" ");
      if (
        root &&
        others.length === 0 &&
        !cardLike.test(text) &&
        row.every((el) => codeable.includes(el))
      ) {
        return finish(row);
      }
    }
  }

  const likely = codeable.filter((el) => {
    if (loginBoxes.includes(el)) {
      return false;
    }
    const short =
      (el.maxLength >= 4 && el.maxLength <= 10) ||
      /numeric|tel/i.test(el.inputMode);
    const text = `${el.name} ${el.id} ${el.placeholder} ${labelText(el)}`;
    // A lone input on the page may be unbounded (no maxlength, no inputmode).
    return (
      (short || typeable.length === 1) && hint.test(text) && !notCode.test(text)
    );
  });
  if (likely.length === 1) {
    return finish(likely);
  }
  return none;
}
