// Reading and writing the boxes of a web page. Within a look (look.ts) each
// answer about the page is worked out once: neighbouring boxes share almost all
// ancestors, and the same lists are asked for several times.

import { looking, notes, oncePerLook } from "./look.ts";

function windowOf(el: Element): Window & typeof globalThis {
  return el.ownerDocument.defaultView ?? window;
}

const styleOf = oncePerLook((el: Element) => windowOf(el).getComputedStyle(el));

const rootHasSize = oncePerLook(
  (doc: Document) => doc.documentElement.getBoundingClientRect().width > 0,
);

/** happy-dom and other layout-less environments report a zero-size root. */
export function hasLayout(doc: Document = document): boolean {
  return rootHasSize(doc);
}

export function transparent(el: Element): boolean {
  const { opacity } = styleOf(el);
  return opacity !== "" && Number.parseFloat(opacity) === 0;
}

/** Whether `rule` holds for `el` and for everything around it. */
function allAround(el: Element, rule: (n: Element) => boolean): boolean {
  const known = notes<Element, boolean>(rule);
  const passed: Element[] = [];
  let answer = true;
  for (let n: Element | null = el; n; n = n.parentElement) {
    const before = known.get(n);
    if (before !== undefined) {
      answer = before;
      break;
    }
    passed.push(n);
    if (!rule(n)) {
      answer = false;
      break;
    }
  }
  for (const n of passed) {
    known.set(n, answer);
  }
  return answer;
}

function displayed(el: Element): boolean {
  return !el.hasAttribute("hidden") && styleOf(el).display !== "none";
}

function invisible(style: CSSStyleDeclaration): boolean {
  return style.visibility === "hidden" || style.visibility === "collapse";
}

/** Not hidden, not display: none or invisible, and not of zero size. */
export const visible = oncePerLook((el: Element): boolean => {
  if (!allAround(el, displayed) || invisible(styleOf(el))) {
    return false;
  }
  if (hasLayout(el.ownerDocument)) {
    const rect = el.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) {
      return false;
    }
  }
  return true;
});

/** What an element must be, opacity aside, for a code box in it to count. */
function exposed(el: Element): boolean {
  return (
    !el.hasAttribute("hidden") &&
    el.getAttribute("aria-hidden") !== "true" &&
    styleOf(el).display !== "none"
  );
}

function exposedAndOpaque(el: Element): boolean {
  return exposed(el) && !transparent(el);
}

function judgeForCode(el: Element, clear: boolean): boolean {
  const around = el.parentElement;
  const shown = clear
    ? exposed(el) && (!around || allAround(around, exposedAndOpaque))
    : allAround(el, exposedAndOpaque);
  if (!shown) {
    return false;
  }
  const style = styleOf(el);
  if (invisible(style)) {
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
  if (hasLayout(el.ownerDocument)) {
    const rect = el.getBoundingClientRect();
    if (rect.width < 8 || rect.height < 8) {
      return false;
    }
  }
  return true;
}

const judgedForCode = oncePerLook((el: Element) => judgeForCode(el, false));

/**
 * Stricter, for code boxes, where pages keep decoys: aria-hidden, opacity 0,
 * clipped away and under 8 px do not count either. `clear` lets the element
 * itself, not what is around it, be opacity 0.
 */
export function visibleForCode(el: Element, clear = false): boolean {
  return clear ? judgeForCode(el, true) : judgedForCode(el);
}

// The lists are kept within a look, so each caller gets a copy of its own.

const inputsOf = oncePerLook((doc: Document) =>
  Array.from(doc.querySelectorAll("input")),
);

export function allInputs(): HTMLInputElement[] {
  return [...inputsOf(document)];
}

const editableOf = oncePerLook((doc: Document) =>
  inputsOf(doc).filter((el) => !el.disabled && !el.readOnly && visible(el)),
);

/** The boxes that can be filled. */
export function editableInputs(): HTMLInputElement[] {
  return [...editableOf(document)];
}

const codeableOf = oncePerLook((doc: Document) =>
  inputsOf(doc).filter(
    (el) => !el.disabled && !el.readOnly && visibleForCode(el),
  ),
);

/** The boxes that can take a code, by the stricter rule. */
export function codeInputs(): HTMLInputElement[] {
  return [...codeableOf(document)];
}

const enabledOf = oncePerLook((doc: Document) =>
  inputsOf(doc).filter((el) => !el.disabled && visible(el)),
);

/** The boxes to read a sent login from: read-only ones hold a value too. */
export function enabledInputs(): HTMLInputElement[] {
  return [...enabledOf(document)];
}

/** The attribute as written: not every engine reflects the property. */
export function autocompleteOf(el: Element): string {
  return el.getAttribute("autocomplete") ?? "";
}

export function autocompleteTokens(el: Element): string[] {
  return autocompleteOf(el).toLowerCase().split(/\s+/);
}

export function hasCardHint(el: Element): boolean {
  return autocompleteTokens(el).some((t) => t.startsWith("cc-"));
}

/** The labels of the page, grouped, each group in page order. */
function labelsBy<K>(
  doc: Document,
  keyOf: (label: HTMLLabelElement) => K | null,
): Map<K, HTMLLabelElement[]> {
  const groups = new Map<K, HTMLLabelElement[]>();
  for (const label of doc.querySelectorAll("label")) {
    const key = keyOf(label);
    if (key) {
      const group = groups.get(key);
      if (group) {
        group.push(label);
      } else {
        groups.set(key, [label]);
      }
    }
  }
  return groups;
}

// An engine may search the whole page for the labels of each box it is asked
// about, so a look reads them once, from the labels' side.
const labelsByControl = oncePerLook((doc: Document) =>
  labelsBy(doc, (label) => label.control),
);
const labelsByFor = oncePerLook((doc: Document) =>
  labelsBy(doc, (label) => label.getAttribute("for")),
);

/** The texts of the labels the browser ties to a box. */
export function labelsOf(el: HTMLInputElement): string[] {
  const labels =
    looking() && el.getRootNode() === document
      ? (labelsByControl(document).get(el) ?? [])
      : Array.from(el.labels ?? []);
  return labels.map((label) => label.textContent ?? "");
}

/** Characters that a quoted selector does not read as written. */
const NOT_LITERAL = /[\\\n\r\f\0]/;

function labelsFor(id: string): Iterable<Element> {
  if (looking() && !NOT_LITERAL.test(id)) {
    return labelsByFor(document).get(id) ?? [];
  }
  return document.querySelectorAll(`label[for="${id.replace(/"/g, '\\"')}"]`);
}

/** aria-label and labels, also those found only by their `for`. */
export function ariaAndLabelTexts(el: HTMLInputElement): string[] {
  const parts = [el.getAttribute("aria-label") ?? "", ...labelsOf(el)];
  if (el.id) {
    for (const label of labelsFor(el.id)) {
      parts.push(label.textContent ?? "");
    }
  }
  return parts;
}

/** Whether `el` comes before `field` on the page. */
export function precedes(el: Element, field: Element): boolean {
  return Boolean(
    field.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_PRECEDING,
  );
}

/** The closest element around all of these. */
export function commonAncestor(fields: Element[]): Element | null {
  let root: Element | null = fields[0].parentElement;
  while (root && !fields.every((b) => root?.contains(b))) {
    root = root.parentElement;
  }
  return root;
}

/** For a sign-up button: a submit type only. */
export const SUBMIT_TYPES = ["submit"];
/** For a sign-in button: a picture can be one too. */
export const SUBMIT_AND_IMAGE_TYPES = ["submit", "image"];

const buttonsAndInputsOf = oncePerLook((doc: Document) =>
  Array.from(
    doc.querySelectorAll<HTMLButtonElement | HTMLInputElement>("button, input"),
  ),
);

/** The visible buttons of a form of those types. Never a link. */
export function formButtons(
  form: HTMLFormElement | null,
  types: string[],
): (HTMLButtonElement | HTMLInputElement)[] {
  if (form === null) {
    return [];
  }
  return buttonsAndInputsOf(document).filter(
    (el) => el.form === form && types.includes(el.type) && visible(el),
  );
}

/**
 * Writes a value as typing would be seen by the page. With `key`, the key
 * events of that character go around it.
 */
export function setValue(
  el: HTMLInputElement,
  value: string,
  key?: string,
): void {
  const win = windowOf(el);
  // The native setter skips any value tracker a framework put on the element.
  const setter = Object.getOwnPropertyDescriptor(
    win.HTMLInputElement.prototype,
    "value",
  )?.set;
  el.focus();
  if (key !== undefined) {
    el.dispatchEvent(new win.KeyboardEvent("keydown", { key, bubbles: true }));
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
