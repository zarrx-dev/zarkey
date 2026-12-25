import type { EntryView } from "@zarkey/native";
import { normalizeEntryPath } from "../lib/entry-path";

/** Most numbered names tried (`name`, `name-2`, `name-3`, ...) before giving up. */
export const MAX_NAME_TRIES = 50;

function two(value: number): string {
  return String(value).padStart(2, "0");
}

/** `YYMMDD-HHmm` of a moment, in the phone's time. */
export function placeholderStamp(now: Date): string {
  const date = `${two(now.getFullYear() % 100)}${two(now.getMonth() + 1)}${two(now.getDate())}`;
  return `${date}-${two(now.getHours())}${two(now.getMinutes())}`;
}

/** A username as the last part of an entry path: no folder separators. */
export function leafOfUsername(username: string | null | undefined): string {
  return (username ?? "").replace(/[\\/]/g, "-").trim();
}

/**
 * Where a generated password is saved: `<site or app name>/<username>`, or
 * `<site or app name>/new-YYMMDD-HHmm` when no username is known.
 */
export function generatedPath(
  site: string,
  username: string | null | undefined,
  now: Date,
): string {
  const leaf = leafOfUsername(username) || `new-${placeholderStamp(now)}`;
  return normalizeEntryPath(`${site}/${leaf}`);
}

/** The path for the nth try: `path`, then `path-2`, `path-3`, ... Never an existing name by itself. */
export function numberedPath(path: string, attempt: number): string {
  return attempt <= 1 ? path : `${path}-${attempt}`;
}

/**
 * The entry a generated password is saved as: the password on the first line, then `login`, `url`
 * and `app` lines (the last only for an app).
 */
export function generatedEntry(
  password: string,
  username: string | null | undefined,
  url: string,
  appPackage: string | null,
): EntryView {
  const login = username?.trim();
  return {
    password,
    login: login ? login : undefined,
    url,
    otpUri: undefined,
    fields: appPackage ? [{ key: "app", value: appPackage }] : [],
    notes: [],
    raw: "",
  };
}

const PLACEHOLDER_LEAF = /^new-\d{6}-\d{4}(-\d+)?$/;

/**
 * The path a corrected entry should have, or null to keep the current one. An entry saved under a
 * placeholder name, or under a name that is not the username, is renamed to `<site>/<username>`.
 */
export function correctedPath(
  currentPath: string,
  site: string,
  username: string,
): string | null {
  const leaf = currentPath.split("/").at(-1) ?? "";
  const wanted = leafOfUsername(username);
  if (!wanted) return null;
  const named =
    !PLACEHOLDER_LEAF.test(leaf) &&
    (leaf === wanted ||
      new RegExp(`^${escapeRegExp(wanted)}-\\d+$`).test(leaf));
  if (named) return null;
  return normalizeEntryPath(`${site}/${wanted}`);
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
