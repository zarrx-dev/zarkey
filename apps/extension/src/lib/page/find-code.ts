// Finds the box or boxes for a one-time code, and the boxes worded around one.
// Writes nothing.

import {
  allInputs,
  ariaAndLabelTexts,
  autocompleteOf,
  codeInputs,
  commonAncestor,
  hasLayout,
  transparent,
  visibleForCode,
} from "./dom.ts";
import { isCardCodeNotOneTime } from "./rules.ts";
import {
  ACCOUNT_ASKED_WORD,
  CARD_ROW,
  CODE_ASKED,
  CODE_HINT,
  CODE_OFFERED,
  CODE_TO_COME,
  FILLER_WORD,
  NEW_PASSWORD_HINT,
  NOT_CODE,
  NUMERIC_MODE,
  ONE_TIME_CODE_HINT,
  PASSWORD_OFFERED,
  wordingOf,
} from "./words.ts";

export interface CodeBoxes {
  /** The code field or the row of boxes; none on a page with a password. */
  fields?: HTMLInputElement[];
  /** Boxes that ask for an email or mobile number to send a code to. */
  loginBoxes: HTMLInputElement[];
  /** The one masked box that asks for a password or a code. */
  passwordOrCode?: HTMLInputElement;
}

/** `type` attributes a code is typed into: the attribute, not the property. */
const TYPEABLE = ["text", "tel", "number", ""];

// The same rule as the username half of CodeWording.asks in the Android app:
// "enter mobile number to get OTP" asks for the number, not for the code.
function asksForAccount(text: string): boolean {
  const said = wordingOf(text);
  // "Password or OTP" is not such a box.
  if (PASSWORD_OFFERED.test(said)) {
    return false;
  }
  const toCome = CODE_TO_COME.exec(said);
  if (!toCome) {
    return false;
  }
  const before = said.slice(0, toCome.index);
  if (CODE_ASKED.test(before)) {
    return false;
  }
  const first = before.split(" ").find((word) => !FILLER_WORD.test(word));
  return ACCOUNT_ASKED_WORD.test(first ?? "");
}

function labelText(el: HTMLInputElement): string {
  return ariaAndLabelTexts(el).join(" ");
}

/** Whether no other box to type into is around these. */
function alone(
  fields: HTMLInputElement[],
  typeable: HTMLInputElement[],
): boolean {
  const root = commonAncestor(fields);
  const scope = fields[0].closest("form") ?? root;
  return (
    root !== null &&
    !typeable.some((el) => !fields.includes(el) && scope?.contains(el))
  );
}

/** A row of one-character boxes, with nothing else to type into around them. */
function oneCharacterRow(
  codeable: HTMLInputElement[],
  typeable: HTMLInputElement[],
): HTMLInputElement[] | undefined {
  const boxes = codeable.filter((el) => el.maxLength === 1);
  if (boxes.length >= 4 && boxes.length <= 10) {
    // Around the boxes themselves, not their whole form.
    const root = commonAncestor(boxes);
    const others = typeable.filter(
      (el) => !boxes.includes(el) && root?.contains(el),
    );
    if (root && others.length === 0) {
      return boxes;
    }
  }
  return undefined;
}

/** Some sites draw the digits themselves and lay one see-through input over them. */
function overlaidInputs(): HTMLInputElement[] {
  return allInputs().filter((el) => {
    if (
      el.disabled ||
      el.readOnly ||
      !TYPEABLE.includes(el.getAttribute("type") ?? "") ||
      !ONE_TIME_CODE_HINT.test(el.autocomplete) ||
      !transparent(el) ||
      !visibleForCode(el, true)
    ) {
      return false;
    }
    // It must be big enough to be that, not a hidden decoy.
    const rect = el.getBoundingClientRect();
    return !hasLayout() || (rect.width >= 120 && rect.height >= 24);
  });
}

/** Boxes named alike and numbered in turn: otpCode-0, otpCode-1, ... */
function numberedRow(
  codeable: HTMLInputElement[],
  typeable: HTMLInputElement[],
): HTMLInputElement[] | undefined {
  for (const attribute of ["name", "id"]) {
    const groups = new Map<string, { el: HTMLInputElement; index: number }[]>();
    for (const el of codeable) {
      const match = /^(.*?)[-_.]?\[?(\d+)\]?$/.exec(
        el.getAttribute(attribute) ?? "",
      );
      if (match && CODE_HINT.test(match[1]) && !NOT_CODE.test(match[1])) {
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
        alone(fields, typeable)
      ) {
        return fields;
      }
    }
  }
  return undefined;
}

/** A row of equally sized small boxes on one line, whatever their maxlength. */
function smallBoxRow(
  codeable: HTMLInputElement[],
  typeable: HTMLInputElement[],
): HTMLInputElement[] | undefined {
  if (!hasLayout()) {
    return undefined;
  }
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
    const text = row
      .map((el) => `${el.autocomplete} ${el.name} ${el.id}`)
      .join(" ");
    if (
      alone(row, typeable) &&
      !CARD_ROW.test(text) &&
      row.every((el) => codeable.includes(el))
    ) {
      return row;
    }
  }
  return undefined;
}

/** The code field or row on a page without a password. */
function codeFields(
  inputs: HTMLInputElement[],
  loginBoxes: HTMLInputElement[],
): HTMLInputElement[] | undefined {
  const typeable = inputs.filter((el) =>
    TYPEABLE.includes(el.getAttribute("type") ?? ""),
  );
  const codeable = typeable.filter((el) => !isCardCodeNotOneTime(el));

  const boxes = oneCharacterRow(codeable, typeable);
  if (boxes) {
    return boxes;
  }
  const oneTime = codeable.filter((el) =>
    ONE_TIME_CODE_HINT.test(el.autocomplete),
  );
  if (oneTime.length === 1) {
    return oneTime;
  }
  // Every box of a split row carries the one-time-code hint.
  if (oneTime.length >= 4 && oneTime.length <= 10) {
    return oneTime;
  }
  if (oneTime.length === 0) {
    const overlays = overlaidInputs();
    if (overlays.length === 1) {
      return overlays;
    }
  }
  const row =
    numberedRow(codeable, typeable) ?? smallBoxRow(codeable, typeable);
  if (row) {
    return row;
  }

  const asked = new Set(loginBoxes);
  const likely = codeable.filter((el) => {
    if (asked.has(el)) {
      return false;
    }
    const short =
      (el.maxLength >= 4 && el.maxLength <= 10) ||
      NUMERIC_MODE.test(el.inputMode);
    const text = `${el.name} ${el.id} ${el.placeholder} ${labelText(el)}`;
    // A lone input on the page may be unbounded (no maxlength, no inputmode).
    return (
      (short || typeable.length === 1) &&
      CODE_HINT.test(text) &&
      !NOT_CODE.test(text)
    );
  });
  return likely.length === 1 ? likely : undefined;
}

/**
 * A masked box that asks for a password or a code takes the code too, so it is
 * found even on a page that has a password.
 */
export function findCode(): CodeBoxes {
  const inputs = codeInputs();
  const loginBoxes = inputs.filter(
    (el) =>
      !ONE_TIME_CODE_HINT.test(el.autocomplete) &&
      [el.placeholder, ...ariaAndLabelTexts(el)].some(asksForAccount),
  );

  const combined = inputs.filter(
    (el) =>
      el.type === "password" &&
      !NEW_PASSWORD_HINT.test(autocompleteOf(el)) &&
      [el.placeholder, ...ariaAndLabelTexts(el)].some((text) => {
        const said = wordingOf(text);
        return PASSWORD_OFFERED.test(said) && CODE_OFFERED.test(said);
      }),
  );
  // With two of them, which one is meant is not known.
  const passwordOrCode = combined.length === 1 ? combined[0] : undefined;

  // A page with a password is no code page.
  const fields = inputs.some((el) => el.type === "password")
    ? undefined
    : codeFields(inputs, loginBoxes);
  return { fields, loginBoxes, passwordOrCode };
}

export type CodeWrite =
  /** The whole code goes into this one field. */
  | { whole: HTMLInputElement }
  /** One character into each of these. */
  | { each: HTMLInputElement[] };

/** Where a code of this length goes; nothing when it does not fit the boxes. */
export function placeCode(
  fields: HTMLInputElement[],
  code: string,
): CodeWrite | undefined {
  if (fields.length === 1) {
    return { whole: fields[0] };
  }
  if (code.length === fields.length) {
    return { each: fields };
  }
  // Counts differ: look for a consecutive run of equally sized boxes of the
  // right length.
  if (hasLayout()) {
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
        return { each: fields.slice(i, j + 1) };
      }
      i = j + 1;
    }
  }
  // Paste path: the first box takes the whole code and the widget spreads it.
  const first = fields[0];
  if (
    ONE_TIME_CODE_HINT.test(first.autocomplete) &&
    (first.maxLength < 0 || first.maxLength >= code.length)
  ) {
    return { whole: first };
  }
  return undefined;
}
