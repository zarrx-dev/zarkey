import { execSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { defineConfig } from "wxt";
import { licenceCollector } from "../../scripts/licences/wxt.mjs";
import { SITE_MATCHES } from "./src/lib/site-matches.ts";

// Every package carries the licences of what is bundled into it.
const licences = licenceCollector(fileURLToPath(new URL(".", import.meta.url)));

const pkg = JSON.parse(
  readFileSync(new URL("./package.json", import.meta.url), "utf8"),
) as { version: string };

function gitCommit(): string | undefined {
  const fromEnv = process.env.ZARKEY_EXT_COMMIT?.trim();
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

const commit = gitCommit();
const versionName = commit ? `${pkg.version} (${commit})` : pkg.version;

// "self-hosted" (default): Chrome or Brave installed from our own update server.
// "store": for the Chrome Web Store and Firefox Add-ons, which do their own updates.
const target = process.env.ZARKEY_EXT_TARGET?.trim() || "self-hosted";
if (target !== "self-hosted" && target !== "store") {
  throw new Error(
    `ZARKEY_EXT_TARGET must be "store" or "self-hosted", got "${target}"`,
  );
}

export default defineConfig({
  srcDir: "src",
  publicDir: "src/public",
  // Firefox builds as Manifest V3 too (WXT would pick V2 for it).
  manifestVersion: 3,
  vite: () => ({ plugins: [licences.plugin] }),
  hooks: {
    // After the build and before `wxt zip` packs the directory. An unknown
    // licence throws here and fails the build.
    "build:done": (wxt) => {
      if (wxt.config.command === "build") licences.write(wxt.config.outDir);
    },
  },
  zip: {
    // The Firefox review needs the source to rebuild: the extension, the shared
    // protocol package and the workspace files, from the repository root.
    name: "zarkey",
    sourcesRoot: "../..",
    sourcesTemplate: "{{name}}-{{packageVersion}}-sources.zip",
    dotSources: true,
    includeSources: [
      "package.json",
      "pnpm-lock.yaml",
      "pnpm-workspace.yaml",
      ".npmrc",
      "LICENSE",
      "README.md",
      "apps/extension/**",
      "packages/protocol/**",
      "scripts/licences/**",
    ],
    excludeSources: [
      "**/node_modules/**",
      "**/.output/**",
      "**/.wxt/**",
      "apps/extension/deploy/**",
      "apps/extension/Dockerfile",
    ],
  },
  manifest: ({ mode, browser }) => {
    const dev = mode === "development";
    const firefox = browser === "firefox";
    return {
      name: dev ? "Zarkey (Dev)" : "Zarkey",
      description:
        "Fill a login from your phone, approved with your fingerprint.",
      // Chrome only updates an installed extension when the version goes up, so
      // the deploy sets ZARKEY_EXT_VERSION from the build number.
      version: process.env.ZARKEY_EXT_VERSION || pkg.version,
      // Chrome shows version_name to users; WXT drops it for Firefox.
      version_name: versionName,
      permissions: ["storage", "activeTab", "scripting", "alarms"],
      // For the offer to save logins, which watches sign-ins on these pages.
      host_permissions: [...SITE_MATCHES],
      // Where Brave looks for updates after the first install. Without it Brave asks
      // the Chrome Web Store, which doesn't know this extension.
      // Store builds and Firefox builds never carry it: the stores update the extension.
      ...(dev || firefox || target === "store"
        ? {}
        : { update_url: "https://zarkey-ext.zarrx.com/updates.xml" }),
      ...(firefox
        ? {
            browser_specific_settings: {
              gecko: {
                id: "zarkey@zarrx.com",
                // 140 is the first desktop release with built-in data consent.
                strict_min_version: "140.0",
                // The site address, and a login being saved, go to the user's
                // own phone through the relay, end-to-end encrypted. Nothing
                // readable reaches us.
                data_collection_permissions: {
                  required: ["browsingActivity", "authenticationInfo"],
                },
              },
              // Needed for data_collection_permissions on Android (built-in consent).
              gecko_android: { strict_min_version: "142.0" },
            },
          }
        : {}),
      icons: {
        16: "icons/16.png",
        32: "icons/32.png",
        48: "icons/48.png",
        128: "icons/128.png",
      },
    };
  },
});
