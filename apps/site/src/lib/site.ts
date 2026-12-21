/** Site-wide constants: one place for the domain, names, links and the main navigation. */

export const SITE_URL = "https://zarkey.zarrx.com";
export const SITE_NAME = "Zarkey";
export const SITE_TAGLINE = "Your passwords stay on your phone.";
export const SITE_DESCRIPTION =
  "Your passwords stay on your phone, not in your browser or our cloud. Approve each login with your fingerprint. Open source, standard pass format.";
export const GITHUB_URL = "https://github.com/zarrx-dev/zarkey";
export const PLAY_STORE_URL =
  "https://play.google.com/store/apps/details?id=com.zarrx.zarkey";
export const CHROME_STORE_URL =
  "https://chromewebstore.google.com/detail/zarkey/fnjjlnbgbbpfpedikefkcmogidpeknbj";

/** Cookie-free Umami analytics, served through this site's own /u route (see public/_worker.js). */
export const ANALYTICS_WEBSITE_ID = "e7928bfa-e34d-45eb-b8f3-6423a2dbc322";
export const ANALYTICS_SCRIPT_URL = "/u/script.js";
export const ANALYTICS_HOST_URL = "/u";
export const ANALYTICS_HELPER_URL = "/zk-analytics.js";
export const ANALYTICS_DOMAIN = "zarkey.zarrx.com";
export const GITHUB_ISSUES_URL = `${GITHUB_URL}/issues`;
export const SUPPORT_EMAIL = "zarkey@zarrx.com";
export const COMPANY_NAME = "Zarrx Technologies";
export const RELAY_GUIDE_PATH = "/docs/self-host/run-the-relay";
export const SECURITY_MODEL_PATH = "/docs/reference/security-model";

export type NavId = "docs" | "try" | "privacy" | "terms" | "support" | "github";

export interface NavLink {
  id: NavId;
  label: string;
  href: string;
  external?: true;
}

export const NAV_LINKS: readonly NavLink[] = [
  { id: "docs", label: "Docs", href: "/docs" },
  { id: "try", label: "Try it", href: "/try" },
  { id: "privacy", label: "Privacy", href: "/privacy" },
  { id: "support", label: "Support", href: "/support" },
  { id: "github", label: "GitHub", href: GITHUB_URL, external: true },
];

export const FOOTER_LINKS: readonly NavLink[] = [
  { id: "docs", label: "Docs", href: "/docs" },
  { id: "try", label: "Try it", href: "/try" },
  { id: "privacy", label: "Privacy", href: "/privacy" },
  { id: "terms", label: "Terms", href: "/terms" },
  { id: "support", label: "Support", href: "/support" },
  { id: "github", label: "GitHub", href: GITHUB_URL, external: true },
];

/** Absolute URL for a site path. */
export function absoluteUrl(path: string): string {
  return new URL(path, SITE_URL).toString();
}
