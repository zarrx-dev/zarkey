import {
  ClearClipboard,
  PassphrasePeriod,
  VaultListStyle,
  WordSeparator,
} from "@zarkey/native";
import type { SyncMode } from "../../lib/settings";
import type { ThemePreference } from "../../theme";

export type Option<T> = { value: T; label: string };

export const themeOptions: Option<ThemePreference>[] = [
  { value: "system", label: "System" },
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
];

export const lockAfterOptions: Option<string>[] = [
  { value: "0", label: "Not at all" },
  { value: "1m", label: "1 minute" },
  { value: "5m", label: "5 minutes" },
  { value: "15m", label: "15 minutes" },
];

export const passphrasePeriodOptions: Option<PassphrasePeriod>[] = [
  { value: PassphrasePeriod.Hours24, label: "Every 24 hours" },
  { value: PassphrasePeriod.Hours72, label: "Every 72 hours" },
  { value: PassphrasePeriod.Days7, label: "Every 7 days" },
  { value: PassphrasePeriod.Never, label: "Never" },
];

export const clearClipboardOptions: Option<ClearClipboard>[] = [
  { value: ClearClipboard.Seconds30, label: "30 seconds" },
  { value: ClearClipboard.Minute1, label: "1 minute" },
  { value: ClearClipboard.Never, label: "Never" },
];

export const syncModeOptions: Option<SyncMode>[] = [
  { value: "open", label: "On open" },
  { value: "interval", label: "Every 15 minutes" },
  { value: "manual", label: "Manual" },
];

export const vaultListOptions: Option<VaultListStyle>[] = [
  { value: VaultListStyle.Flat, label: "Flat" },
  { value: VaultListStyle.Groups, label: "Groups" },
  { value: VaultListStyle.Folders, label: "Folders" },
];

export const separatorOptions: Option<WordSeparator>[] = [
  { value: WordSeparator.Hyphen, label: "Hyphen" },
  { value: WordSeparator.Dot, label: "Dot" },
  { value: WordSeparator.Space, label: "Space" },
  { value: WordSeparator.Underscore, label: "Underscore" },
];

export function labelOf<T>(options: Option<T>[], value: T): string {
  return options.find((option) => option.value === value)?.label ?? "";
}

/** "Stays unlocked 5 minutes" or "Not kept unlocked". */
export function lockSummary(lockAfter: string): string {
  return lockAfter === "0"
    ? "Not kept unlocked"
    : `Stays unlocked ${labelOf(lockAfterOptions, lockAfter).toLowerCase()}`;
}

/** Row value on the Security screen: "5 minutes" or "Not at all". */
export function lockRowValue(lockAfter: string): string {
  return labelOf(lockAfterOptions, lockAfter);
}

const months = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

/** "4 Dec 2026". */
export function shortDate(milliseconds: number): string {
  const date = new Date(milliseconds);
  return `${date.getDate()} ${months[date.getMonth()]} ${date.getFullYear()}`;
}

/** "Today, 14:05", or "4 Dec 2026, 14:05" for another day. */
export function dayAndTime(milliseconds: number, now = Date.now()): string {
  const date = new Date(milliseconds);
  const time = `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
  const today = new Date(now);
  const sameDay =
    date.getFullYear() === today.getFullYear() &&
    date.getMonth() === today.getMonth() &&
    date.getDate() === today.getDate();
  return `${sameDay ? "Today" : shortDate(milliseconds)}, ${time}`;
}

/** Hex fingerprint in groups of four, upper case. */
export function groupFingerprint(fingerprint: string): string {
  const clean = fingerprint.replace(/\s+/g, "").toUpperCase();
  return clean.replace(/(.{4})(?=.)/g, "$1 ");
}

/** Last 16 hex digits, the usual short key id. */
export function shortKeyId(fingerprint: string): string {
  const clean = fingerprint.replace(/\s+/g, "").toUpperCase();
  return clean.length > 16 ? clean.slice(-16) : clean;
}

export function plural(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`;
}
