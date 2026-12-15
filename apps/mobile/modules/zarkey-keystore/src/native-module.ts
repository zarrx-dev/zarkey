import { requireNativeModule } from "expo";

export type PromptOptions = {
  title: string;
  subtitle: string;
};

/** Clock readings: wall clock, time since boot (including sleep) and the boot counter. */
export type ClockStamp = {
  wallClockMs: number;
  elapsedRealtimeMs: number;
  /** -1 when the system does not tell. */
  bootCount: number;
};

export type KeystoreErrorCode =
  | "cancelled"
  | "invalidated"
  | "no-biometrics"
  | "auth-failed"
  | "not-found"
  | "unknown";

type ZarkeyKeystoreNative = {
  saveSecret(
    alias: string,
    secret: string,
    prompt: PromptOptions,
  ): Promise<void>;
  loadSecret(alias: string, prompt: PromptOptions): Promise<string>;
  wrapSecret(secret: string): Promise<string>;
  unwrapSecret(wrapped: string): Promise<string>;
  hasSecret(alias: string): Promise<boolean>;
  deleteSecret(alias: string): Promise<void>;
  biometricsChanged(alias: string): Promise<boolean>;
  getClock(): ClockStamp;
  getRememberedAt(alias: string): ClockStamp | null;
  setScreenSecure(secure: boolean): void;
  getAppIcon(packageName: string): Promise<string | null>;
  getAppLabel(packageName: string): Promise<string | null>;
};

export const nativeModule =
  requireNativeModule<ZarkeyKeystoreNative>("ZarkeyKeystore");
