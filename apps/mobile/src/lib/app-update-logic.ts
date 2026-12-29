/** What to do about an update Google Play offers, given what the user chose before. */
import type { AppUpdate } from "../../modules/zarkey-keystore";

/** "Remind me later" hides the dialog this long. */
export const SNOOZE_MS = 3 * 24 * 60 * 60 * 1000;
/** A clock set back further than this ends the snooze instead of stretching it. */
const CLOCK_BACK_TOLERANCE_MS = 5 * 60 * 1000;
/** Releases from this priority up cannot be put off. */
const CRITICAL_PRIORITY = 4;

export type UpdateChoices = {
  /** When "Remind me later" was last chosen. */
  snoozedAt: number | null;
  /** The version "Skip this version" was chosen for. */
  skippedVersionCode: number | null;
};

export type UpdateDecision = "none" | "dialog" | "critical" | "restart";

function snoozed(snoozedAt: number | null, now: number): boolean {
  if (snoozedAt === null) return false;
  const age = now - snoozedAt;
  return age >= -CLOCK_BACK_TOLERANCE_MS && age < SNOOZE_MS;
}

export function decide(
  update: AppUpdate | null,
  stored: UpdateChoices,
  now: number,
): UpdateDecision {
  if (!update) return "none";
  if (update.downloaded) return "restart";
  if (update.priority >= CRITICAL_PRIORITY && update.immediate) {
    return "critical";
  }
  // Already started, for example still downloading: do not offer it again.
  if (update.inProgress) return "none";
  if (
    update.flexible &&
    !snoozed(stored.snoozedAt, now) &&
    (stored.skippedVersionCode === null ||
      update.versionCode > stored.skippedVersionCode)
  ) {
    return "dialog";
  }
  return "none";
}

/** The stored choices; anything unreadable counts as not chosen. */
export function parseChoices(text: string): UpdateChoices {
  const numberOr = (value: unknown) =>
    typeof value === "number" && Number.isFinite(value) ? value : null;
  try {
    const parsed = JSON.parse(text) as Partial<UpdateChoices> | null;
    return {
      snoozedAt: numberOr(parsed?.snoozedAt),
      skippedVersionCode: numberOr(parsed?.skippedVersionCode),
    };
  } catch {
    return { snoozedAt: null, skippedVersionCode: null };
  }
}
