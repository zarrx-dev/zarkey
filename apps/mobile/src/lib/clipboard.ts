import * as Clipboard from "expo-clipboard";
import { clipboardSeconds, readSettings } from "./files";

let clearTimer: ReturnType<typeof setTimeout> | null = null;

async function clearIfUnchanged(value: string): Promise<void> {
  let unchanged = true;
  try {
    unchanged = (await Clipboard.getStringAsync()) === value;
  } catch {
    // Reading is refused while the app is in the background; clear anyway.
  }
  if (!unchanged) return;
  try {
    await Clipboard.setStringAsync("");
  } catch {
    // Nothing more can be done if the system refuses.
  }
}

/**
 * Copies a secret, marked sensitive, and clears the clipboard after the time chosen in
 * Settings. Returns the number of seconds until it clears, or null when it stays.
 */
export async function copySecret(value: string): Promise<number | null> {
  await Clipboard.setStringAsync(value, { android: { isSensitive: true } });
  if (clearTimer) clearTimeout(clearTimer);
  clearTimer = null;
  const seconds = clipboardSeconds(readSettings().clearClipboard);
  if (seconds === null) return null;
  clearTimer = setTimeout(() => {
    clearTimer = null;
    void clearIfUnchanged(value);
  }, seconds * 1000);
  return seconds;
}

/** Text on the clipboard, or an empty string when it cannot be read. */
export async function pasteText(): Promise<string> {
  try {
    return await Clipboard.getStringAsync();
  } catch {
    return "";
  }
}
