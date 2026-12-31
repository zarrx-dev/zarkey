import { type EntryView, totpNow } from "@zarkey/native";
import type {
  AutofillRequest,
  FillSummary,
  FillValues,
} from "../../modules/zarkey-keystore";
import { copySecret } from "../lib/clipboard";
import { readSettings } from "../lib/files";
import { usernameFromName } from "../lib/name-username";

/**
 * What goes into the fields of another app for an entry. An entry without a login line is filled
 * with its file name as the username, as pass users keep it (github.com/alice), unless that is a
 * suggested name such as `login`. The one-time code is left out here: its own step fills it.
 */
export function fillValues(path: string, entry: EntryView): FillValues {
  const login = entry.login?.trim();
  return {
    username: login || usernameFromName(path) || null,
    password: entry.password,
  };
}

/** The current one-time code of the entry, or null when it has no usable code line. */
export function currentCode(entry: EntryView): string | null {
  if (!entry.otpUri) return null;
  try {
    return totpNow(entry.otpUri).code;
  } catch {
    return null;
  }
}

/** What the service keeps about this fill so the next screen can offer the entry's code. */
export function fillSummary(path: string, entry: EntryView): FillSummary {
  return { path, hasCode: currentCode(entry) !== null };
}

/**
 * After a password fill, only with "Copy one-time code after filling" on: when the entry has a code
 * and the screen has no code field to put it in, copy it (sensitive, cleared after the time in
 * Security). Never throws.
 */
export async function copyCodeAfterFill(
  entry: EntryView,
  request: AutofillRequest,
): Promise<void> {
  if (!readSettings().copyCodeAfterFill) return;
  if (request.hasCodeField) return;
  if (!request.hasPasswordField || !entry.password) return;
  const code = currentCode(entry);
  if (code === null) return;
  try {
    await copySecret(code);
  } catch {
    // The login is filled either way.
  }
}
