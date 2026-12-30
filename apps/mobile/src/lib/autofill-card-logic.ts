/** Which autofill card the vault shows, given the phone's settings and earlier choices. */
import type { BrowserAutofillState } from "../../modules/zarkey-keystore";

/** "Not now" hides a card this long. */
export const CARD_SNOOZE_MS = 14 * 24 * 60 * 60 * 1000;
/** A clock set back further than this ends the snooze instead of stretching it. */
const CLOCK_BACK_TOLERANCE_MS = 5 * 60 * 1000;

export type CardChoices = {
  /** When "Not now" was last chosen on each card. */
  autofillSnoozedAt: number | null;
  browserSnoozedAt: number | null;
  /** "Never" on the autofill card, or autofill turned off inside Zarkey. */
  autofillNever: boolean;
  /** Packages "Never" was chosen for. */
  browserNever: string[];
};

export type AutofillCard =
  | { kind: "autofill" }
  | { kind: "browsers"; browsers: BrowserAutofillState[] };

function snoozed(snoozedAt: number | null, now: number): boolean {
  if (snoozedAt === null) return false;
  const age = now - snoozedAt;
  return age >= -CLOCK_BACK_TOLERANCE_MS && age < CARD_SNOOZE_MS;
}

export function decideCard(
  autofillOn: boolean,
  browsers: BrowserAutofillState[],
  choices: CardChoices,
  now: number,
): AutofillCard | null {
  if (choices.autofillNever) return null;
  if (!autofillOn) {
    return snoozed(choices.autofillSnoozedAt, now)
      ? null
      : { kind: "autofill" };
  }
  // Only a browser that says "off" itself; unknown is never guessed.
  const off = browsers.filter(
    (browser) =>
      browser.state === "off" &&
      !choices.browserNever.includes(browser.packageName),
  );
  if (off.length === 0 || snoozed(choices.browserSnoozedAt, now)) return null;
  return { kind: "browsers", browsers: off };
}

export function cardTitle(card: AutofillCard): string {
  if (card.kind === "autofill") return "Fill passwords in other apps";
  const names = card.browsers.map((browser) => browser.label);
  const last = names.pop() ?? "";
  const list = names.length > 0 ? `${names.join(", ")} and ${last}` : last;
  return `Fill passwords in ${list}`;
}

/** The stored choices; anything unreadable counts as not chosen. */
export function parseCardChoices(text: string): CardChoices {
  const numberOr = (value: unknown) =>
    typeof value === "number" && Number.isFinite(value) ? value : null;
  let parsed: Partial<CardChoices> | null = null;
  try {
    parsed = JSON.parse(text) as Partial<CardChoices> | null;
  } catch {
    // Read as nothing chosen.
  }
  return {
    autofillSnoozedAt: numberOr(parsed?.autofillSnoozedAt),
    browserSnoozedAt: numberOr(parsed?.browserSnoozedAt),
    autofillNever: parsed?.autofillNever === true,
    browserNever: Array.isArray(parsed?.browserNever)
      ? parsed.browserNever.filter((item) => typeof item === "string")
      : [],
  };
}
