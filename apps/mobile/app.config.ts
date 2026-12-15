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
  extra: { ...config.extra, appVariant: isDev ? "development" : undefined },
});
