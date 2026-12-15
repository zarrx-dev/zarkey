import type { EntryView } from "@zarkey/native";
import { indexSyncEntry } from "../../modules/zarkey-keystore";

const APP_KEY = "app";

function isAppField(key: string): boolean {
  return key.trim().toLowerCase() === APP_KEY;
}

/** The Android package in an entry's `app:` line, or null when it has none. */
export function appLineOf(entry: EntryView): string | null {
  const value = entry.fields.find((field) => isAppField(field.key))?.value;
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
}

/**
 * The entry with its `app:` line set to `packageName`: replaced when the entry has one, appended
 * otherwise. Null when it already says exactly that, so nothing needs saving.
 *
 * The core writes `login` and `url` from their own properties as well as from `fields`, so both
 * are cleared here; the lines stay in `fields` where they were read.
 */
export function withAppLine(
  entry: EntryView,
  packageName: string,
): EntryView | null {
  if (appLineOf(entry) === packageName) return null;
  let replaced = false;
  const fields = entry.fields.flatMap((field) => {
    if (!isAppField(field.key)) return [field];
    if (replaced) return [];
    replaced = true;
    return [{ ...field, value: packageName }];
  });
  if (!replaced) fields.push({ key: APP_KEY, value: packageName });
  return { ...entry, login: undefined, url: undefined, fields };
}

/**
 * The entry without its `app:` line, or null when it has none, so nothing needs saving. Cleared
 * `login` and `url` as in {@link withAppLine}.
 */
export function withoutAppLine(entry: EntryView): EntryView | null {
  if (!entry.fields.some((field) => isAppField(field.key))) return null;
  return {
    ...entry,
    login: undefined,
    url: undefined,
    fields: entry.fields.filter((field) => !isAppField(field.key)),
  };
}

/** Records the entry's `app:` line in the autofill index. Never throws; fire and forget. */
export function syncAutofillIndex(path: string, entry: EntryView): void {
  void indexSyncEntry(path, appLineOf(entry));
}
