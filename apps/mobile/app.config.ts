import { execSync } from "node:child_process";
import type { ConfigContext, ExpoConfig } from "expo/config";

// app.json is the base config. APP_VARIANT=development builds a separate
// "Zarkey (Dev)" app that installs alongside the normal one, with its own
// package, URL scheme and an amber "DEV" icon label.
const isDev = process.env.APP_VARIANT === "development";
const appId = isDev ? "com.zarrx.zarkey.dev" : "com.zarrx.zarkey";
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

export default ({ config }: ConfigContext): ExpoConfig => ({
  ...config,
  name: isDev ? "Zarkey (Dev)" : "Zarkey",
  slug: config.slug ?? "zarkey",
  owner: "zarrxs-team",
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
    ...config.extra,
    appVariant: isDev ? "development" : undefined,
    commit: gitCommit(),
  },
});
