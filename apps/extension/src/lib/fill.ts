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
 * field before that password field and the password field itself.
 */
export function scanLoginForm(
  fill: { username?: string; password: string } | null,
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

  const inputs = Array.from(doc.querySelectorAll("input")).filter(
    (el) => !el.disabled && !el.readOnly && visible(el),
  );
  const password = inputs.find((el) => el.type === "password");
  if (!password) {
    return { hasPassword: false, usernameFilled: false, passwordFilled: false };
  }
  if (!fill) {
    return { hasPassword: true, usernameFilled: false, passwordFilled: false };
  }

  const before = inputs.filter(
    (el) =>
      ["text", "email", "tel"].includes(el.type) &&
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
  const passwords = inputs.filter(
    (el) => el.type === "password" || revealed.includes(el),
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
 * set to null it only looks for that field. Otherwise it also fills it.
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
  if (inputs.some((el) => el.type === "password")) {
    return none;
  }
  const nameLike = /user|login|e-?mail|phone|mobile|account|identifier/i;
  const field = inputs.find(
    (el) =>
      ["text", "email", "tel"].includes(el.type) &&
      (el.type === "email" ||
        /username|email/i.test(el.autocomplete) ||
        nameLike.test(el.name) ||
        nameLike.test(el.id)),
  );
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
  const passwordShown = Array.from(doc.querySelectorAll("input")).some(
    (input) => input.type === "password" && visible(input),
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
 * field, or one character per box when the page uses a row of boxes.
 */
export function scanCodeForm(code: string | null): CodeScan {
  const doc = document;
  const win = doc.defaultView ?? window;
  const hasLayout = doc.documentElement.getBoundingClientRect().width > 0;

  function visible(el: Element): boolean {
    for (let n: Element | null = el; n; n = n.parentElement) {
      if (n.hasAttribute("hidden")) {
        return false;
      }
      if (n.getAttribute("aria-hidden") === "true") {
        return false;
      }
      const s = win.getComputedStyle(n);
      if (s.display === "none") {
        return false;
      }
      if (s.opacity !== "" && Number.parseFloat(s.opacity) === 0) {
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
  if (inputs.some((el) => el.type === "password")) {
    return none;
  }
  const typeable = inputs.filter((el) =>
    ["text", "tel", "number", ""].includes(el.getAttribute("type") ?? ""),
  );

  function finish(fields: HTMLInputElement[]): CodeScan {
    if (code === null) {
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
  const boxes = typeable.filter((el) => el.maxLength === 1);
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

  const oneTime = typeable.filter((el) =>
    /one-time-code/i.test(el.autocomplete),
  );
  if (oneTime.length === 1) {
    return finish(oneTime);
  }
  // Every box of a split row carries the one-time-code hint.
  if (oneTime.length >= 4 && oneTime.length <= 10) {
    return finish(oneTime);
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
      if (root && others.length === 0 && !cardLike.test(text)) {
        return finish(row);
      }
    }
  }

  const hint = /otp|code|2fa|totp|verif|authenticat/i;
  const notCode = /zip|postal|post-?code|promo|coupon|voucher|discount|gift/i;
  function labelText(el: HTMLInputElement): string {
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
    return parts.join(" ");
  }
  const likely = typeable.filter((el) => {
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
