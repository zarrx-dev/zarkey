import Constants from "expo-constants";

/** True in the dev variant (APP_VARIANT=development), which is only used for testing. */
export function isDevVariant(): boolean {
  return Constants.expoConfig?.extra?.appVariant === "development";
}

export function appVersion(): string {
  return Constants.expoConfig?.version ?? "0.1.0";
}

/** Short git commit the build or update was made from. Only the dev variant shows it. */
export function appCommit(): string | undefined {
  if (!isDevVariant()) return undefined;
  const commit: unknown = Constants.expoConfig?.extra?.commit;
  return typeof commit === "string" && commit ? commit : undefined;
}
