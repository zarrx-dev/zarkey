import { execSync } from "node:child_process";
import type { ConfigContext, ExpoConfig } from "expo/config";

// app.json is the base config. APP_VARIANT=development builds a separate
// "Zarkey (Dev)" app that installs alongside the normal one, with its own
// package, URL scheme and an amber "DEV" icon label.
const isDev = process.env.APP_VARIANT === "development";

// Self-builders set these to build under their own app ID and Expo project.
//   ZARKEY_APP_ID          Android package / iOS bundle id (development builds append ".dev")
//   ZARKEY_EAS_PROJECT_ID  their Expo project id
//   ZARKEY_EXPO_OWNER      their Expo account or organization
// With ZARKEY_APP_ID set, the official Expo project is never used: owner and project id
// come only from the two variables above, or are left out.
const OFFICIAL_APP_ID = "com.zarrx.zarkey";
const OFFICIAL_EXPO_OWNER = "zarrxs-team";
const OFFICIAL_EAS_PROJECT_ID = "bc6916ff-1a49-4413-9031-a631d92f512b";
const APP_ID_PATTERN = /^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z][A-Za-z0-9_]*)+$/;

function envValue(name: string): string | undefined {
  return process.env[name]?.trim() || undefined;
}

const customAppId = envValue("ZARKEY_APP_ID");
if (customAppId && !APP_ID_PATTERN.test(customAppId)) {
  throw new Error(
    `ZARKEY_APP_ID "${customAppId}" is not a valid app ID. Use at least two dot-separated segments, each starting with a letter and containing only letters, digits and underscores, for example com.example.zarkey.`,
  );
}
const baseAppId = customAppId ?? OFFICIAL_APP_ID;
const appId = isDev ? `${baseAppId}.dev` : baseAppId;
const expoOwner =
  envValue("ZARKEY_EXPO_OWNER") ??
  (customAppId ? undefined : OFFICIAL_EXPO_OWNER);
const easProjectId =
  envValue("ZARKEY_EAS_PROJECT_ID") ??
  (customAppId ? undefined : OFFICIAL_EAS_PROJECT_ID);
const icon = isDev ? "./assets/icon-dev.png" : "./assets/icon.png";
const adaptiveForeground = isDev
  ? "./assets/android-icon-foreground-dev.png"
  : "./assets/android-icon-foreground.png";

// Short commit hash: GIT_COMMIT when set (builds from a git archive have no .git),
// otherwise the checkout's HEAD. `eas update` evaluates this config too, so each
// update's manifest carries its own commit.
function gitCommit(): string | undefined {
  const fromEnv = process.env.GIT_COMMIT?.trim();
  if (fromEnv) return fromEnv.slice(0, 7);
  try {
    const out = execSync("git rev-parse --short=7 HEAD", {
      stdio: ["ignore", "pipe", "ignore"],
    })
      .toString()
      .trim();
    return out || undefined;
  } catch {
    return undefined;
  }
}

// app.json holds the official project id; replace or drop it according to the env above.
function extraWithProject(extra: ExpoConfig["extra"]): ExpoConfig["extra"] {
  const { eas, ...rest } = extra ?? {};
  return {
    ...rest,
    ...(easProjectId ? { eas: { ...eas, projectId: easProjectId } } : {}),
  };
}

export default ({ config }: ConfigContext): ExpoConfig => ({
  ...config,
  name: isDev ? "Zarkey (Dev)" : "Zarkey",
  slug: config.slug ?? "zarkey",
  owner: expoOwner,
  scheme: isDev ? "zarkey-dev" : "zarkey",
  version: isDev ? `${config.version ?? "0.1.0"}-dev` : config.version,
  icon,
  ios: { ...config.ios, bundleIdentifier: appId },
  android: {
    ...config.android,
    package: appId,
    // Keep the secret key, store and git credentials out of cloud backup and device transfer.
    allowBackup: false,
    googleServicesFile: "./google-services.json",
    adaptiveIcon: {
      ...config.android?.adaptiveIcon,
      foregroundImage: adaptiveForeground,
    },
  },
  extra: {
    ...extraWithProject(config.extra),
    appVariant: isDev ? "development" : undefined,
    commit: gitCommit(),
  },
});
