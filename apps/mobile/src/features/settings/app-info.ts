import * as Application from "expo-application";
import Constants from "expo-constants";

/** True in the dev variant (APP_VARIANT=development), which is only used for testing. */
export function isDevVariant(): boolean {
  return Constants.expoConfig?.extra?.appVariant === "development";
}

export function appVersion(): string {
  return Constants.expoConfig?.version ?? "0.1.0";
}

/** Native build number (the Android version code); remote versioning keeps it out of the config. */
export function appBuild(): string | undefined {
  const native = Application.nativeBuildVersion;
  if (native) return native;
  const code = Constants.expoConfig?.android?.versionCode;
  return code === undefined ? undefined : String(code);
}

/** Short git commit the build or update was made from, when known. */
export function appCommit(): string | undefined {
  const commit: unknown = Constants.expoConfig?.extra?.commit;
  return typeof commit === "string" && commit ? commit : undefined;
}
