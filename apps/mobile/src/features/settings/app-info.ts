import Constants from "expo-constants";

/** True in the dev variant (APP_VARIANT=development), which is only used for testing. */
export function isDevVariant(): boolean {
  return Constants.expoConfig?.extra?.appVariant === "development";
}

export function appVersion(): string {
  return Constants.expoConfig?.version ?? "0.1.0";
}

/** Android version code as the build number, when the config has one. */
export function appBuild(): string | undefined {
  const code = Constants.expoConfig?.android?.versionCode;
  return code === undefined ? undefined : String(code);
}
