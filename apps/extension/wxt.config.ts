import { readFileSync } from "node:fs";
import { defineConfig } from "wxt";

const pkg = JSON.parse(
  readFileSync(new URL("./package.json", import.meta.url), "utf8"),
) as { version: string };

export default defineConfig({
  srcDir: "src",
  publicDir: "src/public",
  manifest: ({ mode }) => {
    const dev = mode === "development";
    return {
      name: dev ? "Zarkey (Dev)" : "Zarkey",
      description:
        "Fill a login from your phone, approved with your fingerprint.",
      // Chrome only updates an installed extension when the version goes up, so
      // the deploy sets ZARKEY_EXT_VERSION from the build number.
      version: process.env.ZARKEY_EXT_VERSION || pkg.version,
      permissions: ["storage", "activeTab", "scripting", "alarms"],
      // The dev build only: lets the end-to-end test run the popup in a tab.
      // A production build asks for no host permissions at all.
      ...(dev
        ? { host_permissions: ["http://127.0.0.1/*", "http://localhost/*"] }
        : {}),
      // Where Brave looks for updates after the first install. Without it Brave asks
      // the Chrome Web Store, which doesn't know this extension.
      ...(dev
        ? {}
        : { update_url: "https://zarkey-ext.zarrx.com/updates.xml" }),
      icons: {
        16: "icons/16.png",
        32: "icons/32.png",
        48: "icons/48.png",
        128: "icons/128.png",
      },
    };
  },
});
