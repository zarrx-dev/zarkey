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
  if (usernameField && fill.username !== undefined) {
    setValue(usernameField, fill.username);
    usernameFilled = true;
  }
  setValue(password, fill.password);
  return { hasPassword: true, usernameFilled, passwordFilled: true };
}

export interface SignupScan {
  /** A visible new-password field, or two visible password fields in one form, exists. */
  isSignup: boolean;
  /** The username or email already typed on the page; empty when there is none. */
  username: string;
  /** The password was written into every new-password field. */
  passwordFilled: boolean;
  /** The username field was empty and got the username. */
  usernameFilled: boolean;
}

/**
 * Runs inside the page through `chrome.scripting.executeScript`, so it must
 * not use anything from outside its own body. Finds a sign-up page: a visible
 * password field with autocomplete="new-password", or two or more visible
 * password fields in the same form. With `fill` set to null it only reports
 * that and the username typed so far. Otherwise it also writes the password
 * into every new-password field (password and confirm) and the username into
 * the username field if that is empty. It never returns the password.
 */
export function scanSignupForm(
  fill: { username: string; password: string } | null,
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
  const passwords = inputs.filter((el) => el.type === "password");
  const perForm = new Map<HTMLFormElement | null, number>();
  for (const el of passwords) {
    perForm.set(el.form, (perForm.get(el.form) ?? 0) + 1);
  }
  const targets = passwords.filter(
    (el) =>
      /new-password/i.test(el.autocomplete) || (perForm.get(el.form) ?? 0) >= 2,
  );
  if (targets.length === 0) {
    return none;
  }

  const first = targets[0];
  const before = inputs.filter(
    (el) =>
      ["text", "email", "tel"].includes(el.type) &&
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
  if (username === null) {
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
  if (value === null) {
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
