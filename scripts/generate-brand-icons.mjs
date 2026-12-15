// Builds apps/mobile/src/lib/brand-icons.json from the simple-icons package (CC0).
// Run once after changing the package version or the overrides:
//   node /home/shahzar/workspace/zarkey/scripts/generate-brand-icons.mjs
//
// Output shape: { icons: { [slug]: [hex, svgPath] }, domains: { [domain]: slug } }
// `domains` holds the hand-kept overrides below and the host of each icon's own source URL.
// The app also tries "<slug>.<tld>" for common top-level domains at lookup time, so those
// guesses are not stored here.
//
// Brands the package dropped (Amazon, AWS) come from brand-icons-extra.json, copied from
// the approved design assets.

import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const mobile = join(here, "..", "apps", "mobile");
const require = createRequire(join(mobile, "package.json"));
const all = require("simple-icons");

/** Very common sites, pinned by hand: domain -> simple-icons slug. */
const overrides = {
  "google.com": "google",
  "google.co.in": "google",
  "gmail.com": "gmail",
  "github.com": "github",
  "amazon.com": "amazon",
  "amazon.in": "amazon",
  "amazon.co.uk": "amazon",
  "amazon.de": "amazon",
  "aws.amazon.com": "amazonwebservices",
  "amazonaws.com": "amazonwebservices",
  "microsoft.com": "microsoft",
  "live.com": "microsoft",
  "microsoftonline.com": "microsoft",
  "office.com": "microsoftoffice",
  "outlook.com": "microsoftoutlook",
  "hotmail.com": "microsoftoutlook",
  "apple.com": "apple",
  "icloud.com": "icloud",
  "facebook.com": "facebook",
  "fb.com": "facebook",
  "instagram.com": "instagram",
  "x.com": "x",
  "twitter.com": "x",
  "linkedin.com": "linkedin",
  "netflix.com": "netflix",
  "paypal.com": "paypal",
  "gitlab.com": "gitlab",
  "cloudflare.com": "cloudflare",
  "youtube.com": "youtube",
  "reddit.com": "reddit",
  "dropbox.com": "dropbox",
  "spotify.com": "spotify",
  "whatsapp.com": "whatsapp",
  "telegram.org": "telegram",
  "discord.com": "discord",
  "slack.com": "slack",
  "zoom.us": "zoom",
};

/** Hosts that only say where an icon file was found, not whose brand it is. */
const hostingHosts = new Set([
  "github.com",
  "raw.githubusercontent.com",
  "gitlab.com",
  "commons.wikimedia.org",
  "upload.wikimedia.org",
  "wikimedia.org",
  "en.wikipedia.org",
  "wikipedia.org",
  "bitbucket.org",
  "figma.com",
  "drive.google.com",
  "play.google.com",
  "web.archive.org",
  "archive.org",
  "npmjs.com",
  "crates.io",
  "pypi.org",
]);

const bySlug = new Map();
for (const value of Object.values(all)) {
  if (value && typeof value === "object" && value.slug && value.path) {
    bySlug.set(value.slug, {
      hex: value.hex,
      path: value.path,
      source: value.source,
    });
  }
}
const extras = JSON.parse(
  readFileSync(join(here, "brand-icons-extra.json"), "utf8"),
);
for (const [slug, [hex, path]] of Object.entries(extras)) {
  if (!bySlug.has(slug)) bySlug.set(slug, { hex, path });
}

const domains = new Map();
function claim(domain, slug) {
  const key = domain.toLowerCase();
  if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(key)) return;
  if (!domains.has(key)) domains.set(key, slug);
}

for (const [domain, slug] of Object.entries(overrides)) {
  if (!bySlug.has(slug)) {
    // Brands the package dropped simply get no built-in icon.
    console.warn(`override ${domain}: no icon with slug ${slug}, skipped`);
    continue;
  }
  claim(domain, slug);
}

for (const [slug, icon] of bySlug) {
  if (!icon.source) continue;
  try {
    const host = new URL(icon.source).hostname.replace(/^www\./, "");
    if (hostingHosts.has(host) || host.endsWith(".github.io")) continue;
    claim(host, slug);
  } catch {
    // A source that is not a URL gives no domain.
  }
}

const icons = {};
for (const slug of [...bySlug.keys()].sort()) {
  const icon = bySlug.get(slug);
  icons[slug] = [icon.hex, icon.path];
}
const sortedDomains = Object.fromEntries(
  [...domains.entries()].sort(([a], [b]) => a.localeCompare(b)),
);

const out = join(mobile, "src", "lib", "brand-icons.json");
writeFileSync(out, `${JSON.stringify({ icons, domains: sortedDomains })}\n`);
console.log(
  `${Object.keys(icons).length} icons, ${domains.size} domains -> ${out}`,
);
