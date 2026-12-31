import {
  type ClockStamp,
  type KeystoreErrorCode,
  nativeModule,
  type PromptOptions,
  type UnlockMethod,
} from "./native-module";

export * from "./app-update";
export * from "./autofill";
export * from "./lock";

export type { ClockStamp, KeystoreErrorCode, PromptOptions, UnlockMethod };

const CODES: readonly KeystoreErrorCode[] = [
  "cancelled",
  "invalidated",
  "no-biometrics",
  "auth-failed",
  "not-found",
  "unknown",
];

/** Every failure of this module, with a stable `code` the UI can show. */
export class KeystoreError extends Error {
  readonly code: KeystoreErrorCode;

  constructor(code: KeystoreErrorCode, message: string) {
    super(message);
    this.name = "KeystoreError";
    this.code = code;
  }

  static is(error: unknown): error is KeystoreError {
    return error instanceof KeystoreError;
  }
}

function normalize(error: unknown): KeystoreError {
  if (error instanceof Error) {
    const code = (error as Error & { code?: unknown }).code;
    const known = CODES.find((c) => c === code);
    return new KeystoreError(known ?? "unknown", error.message);
  }
  return new KeystoreError("unknown", String(error));
}

async function call<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    throw normalize(error);
  }
}

/** Encrypts `secret` with a Keystore key that needs the user's fingerprint or screen lock. */
export function saveSecret(
  alias: string,
  secret: string,
  prompt: PromptOptions,
): Promise<void> {
  return call(() => nativeModule.saveSecret(alias, secret, prompt));
}

/** Shows the prompt and returns the stored secret. */
export function loadSecret(
  alias: string,
  prompt: PromptOptions,
): Promise<string> {
  return call(() => nativeModule.loadSecret(alias, prompt));
}

/**
 * Wraps a short secret with a Keystore key that needs no fingerprint, and returns text to keep in
 * a private file. For pairing secrets that must be readable before the unlock step.
 */
export function wrapSecret(secret: string): Promise<string> {
  return call(() => nativeModule.wrapSecret(secret));
}

/** Opens text made by `wrapSecret`. Shows no prompt. */
export function unwrapSecret(wrapped: string): Promise<string> {
  return call(() => nativeModule.unwrapSecret(wrapped));
}

export function hasSecret(alias: string): Promise<boolean> {
  return call(() => nativeModule.hasSecret(alias));
}

export function deleteSecret(alias: string): Promise<void> {
  return call(() => nativeModule.deleteSecret(alias));
}

/** True when a fingerprint was added since the secret was saved. Shows no prompt. */
export function biometricsChanged(alias: string): Promise<boolean> {
  return call(() => nativeModule.biometricsChanged(alias));
}

/** Wall clock, elapsed realtime and boot count right now. */
export function getClock(): ClockStamp {
  return nativeModule.getClock();
}

/** Clock readings taken when the secret was stored, or null when none were saved. */
export function getRememberedAt(alias: string): ClockStamp | null {
  return nativeModule.getRememberedAt(alias);
}

/** Fingerprint, the screen lock or neither, as the phone is set up right now. Shows no prompt. */
export function getUnlockMethod(): UnlockMethod {
  return nativeModule.getUnlockMethod();
}

/**
 * File uri of an installed app's launcher icon (a cached PNG), or null when the app is not
 * installed or Android hides it from this app. Read locally, never fails.
 */
export async function getAppIcon(packageName: string): Promise<string | null> {
  try {
    return await nativeModule.getAppIcon(packageName);
  } catch {
    return null;
  }
}

/** The user-visible name of an installed app, or null when it is not installed or not visible. */
export async function getAppLabel(packageName: string): Promise<string | null> {
  try {
    return await nativeModule.getAppLabel(packageName);
  } catch {
    return null;
  }
}

/** Blocks screenshots and hides the app in the recents list while on (Android FLAG_SECURE). */
export function setScreenSecure(secure: boolean): void {
  nativeModule.setScreenSecure(secure);
}
