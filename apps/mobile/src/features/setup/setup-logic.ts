import { FfiError, isStoreRecipient } from "@zarkey/native";
import { appPaths } from "../../lib/paths";
import { writeTextFile } from "./setup-files";

export type SetupMode = "clone" | "new" | "local";

export function parseMode(value: string | string[] | undefined): SetupMode {
  const text = Array.isArray(value) ? value[0] : value;
  return text === "new" || text === "local" ? text : "clone";
}

/** Saves this phone's key pair in the private files of the app. */
export function savePhoneKeys(secretKey: string, publicKey: string): void {
  writeTextFile(appPaths.phoneSecretKey, secretKey);
  writeTextFile(appPaths.phonePublicKey, publicKey);
}

/** True when the store's root .gpg-id already names this public key (any form of id). */
export function storeIncludes(publicKey: string): boolean {
  try {
    return isStoreRecipient(appPaths.store, publicKey);
  } catch {
    return false;
  }
}

/** Eight digits taken from a fingerprint, shown on both devices to compare. */
export function shortCode(fingerprint: string): string {
  const clean = fingerprint.replace(/\s+/g, "");
  const digits = (Number.parseInt(clean.slice(0, 12), 16) % 100_000_000)
    .toString()
    .padStart(8, "0");
  return `${digits.slice(0, 4)} ${digits.slice(4)}`;
}

/** Fewest characters a new passphrase may have. */
export const MIN_PASSPHRASE = 8;

/** Error for a new passphrase that is typed but too short; undefined when fine or empty. */
export function shortPassphraseError(passphrase: string): string | undefined {
  return passphrase.length > 0 && passphrase.length < MIN_PASSPHRASE
    ? `At least ${MIN_PASSPHRASE} characters`
    : undefined;
}

export function isWrongPassphrase(error: unknown): boolean {
  return FfiError.instanceOf(error) && error.inner.kind === "wrong-passphrase";
}

/** The key's own passphrase protection is something this build cannot read. */
export function isUnsupportedKeyProtection(error: unknown): boolean {
  return (
    FfiError.instanceOf(error) &&
    error.inner.kind === "unsupported-key-protection"
  );
}

/** Short name of why a connection failed, for the red chip. */
export function failureChip(error: unknown): string {
  const text = (
    FfiError.instanceOf(error)
      ? `${error.inner.kind} ${error.inner.message}`
      : error instanceof Error
        ? error.message
        : ""
  ).toLowerCase();
  if (/host key|hostkey|known.?hosts|fingerprint/.test(text)) {
    return "Host key changed";
  }
  if (/auth|permission denied|credential|401|403|publickey|token/.test(text)) {
    return "Authentication failed";
  }
  if (/not found|404|does not exist|no such repo/.test(text)) {
    return "Repository not found";
  }
  if (/resolve|dns|host not|nodename|unknown host/.test(text)) {
    return "Host not found";
  }
  if (/network|connect|timed out|timeout|unreachable|refused/.test(text)) {
    return "No connection";
  }
  return "Could not connect";
}
