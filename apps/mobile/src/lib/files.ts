import {
  ClearClipboard,
  defaultSettings,
  loadSettings,
  type Settings,
} from "@zarkey/native";
import { Directory, File } from "expo-file-system";
import { appPaths } from "./paths";

function uriOf(path: string): string {
  return `file://${path}`;
}

export function fileExists(path: string): boolean {
  return new File(uriOf(path)).exists;
}

export function directoryExists(path: string): boolean {
  return new Directory(uriOf(path)).exists;
}

/** UTF-8 bytes of a text, in a buffer of exactly its size. */
export function textToBytes(text: string): ArrayBuffer {
  const bytes = new TextEncoder().encode(text);
  return bytes.buffer.slice(
    bytes.byteOffset,
    bytes.byteOffset + bytes.byteLength,
  ) as ArrayBuffer;
}

export function readTextFile(path: string): Promise<string> {
  return new File(uriOf(path)).text();
}

/** Settings from the JSON file, or the defaults when it is missing or unreadable. */
export function readSettings(): Settings {
  try {
    return loadSettings(appPaths.settings);
  } catch {
    return defaultSettings();
  }
}

/** Seconds after which a copied secret is cleared, or null for never. */
export function clipboardSeconds(setting: ClearClipboard): number | null {
  switch (setting) {
    case ClearClipboard.Seconds30:
      return 30;
    case ClearClipboard.Minute1:
      return 60;
    default:
      return null;
  }
}
