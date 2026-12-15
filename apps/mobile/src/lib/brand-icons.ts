/** Built-in brand icons from simple-icons (CC0), found by domain. See scripts/generate-brand-icons.mjs. */

export type BrandIcon = {
  /** SVG path in a 24 by 24 box. */
  path: string;
  /** Brand colour as 6 hex digits, no #. */
  hex: string;
};

type BrandData = {
  icons: Record<string, [string, string]>;
  domains: Record<string, string>;
};

/** Top-level domains a brand name is tried against, as in github.com or vercel.app. */
const GUESS_TLDS = new Set([
  "com",
  "org",
  "net",
  "io",
  "in",
  "co",
  "app",
  "dev",
  "ai",
  "tv",
  "me",
  "so",
  "sh",
]);

/** Shared hosting domains: a site on them is not the hosting brand. */
const SHARED_HOSTS = new Set([
  "github.io",
  "gitlab.io",
  "vercel.app",
  "netlify.app",
  "web.app",
  "pages.dev",
  "workers.dev",
]);

let data: BrandData | null = null;
const memo = new Map<string, BrandIcon | null>();

const listeners = new Set<() => void>();
let scheduled = false;

/** True once the brand data is loaded; lookups return null before that. */
export function brandsReady(): boolean {
  return data !== null;
}

export function subscribeBrands(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/**
 * Loads the large JSON once, after the current interactions, so the first render is not held
 * up. Everything subscribed (one shared signal) re-renders when it is ready.
 */
export function scheduleBrandLoad(): void {
  if (scheduled || data) return;
  scheduled = true;
  // Not InteractionManager (gone from react-native 0.88): a timer lets the first frame draw.
  setTimeout(() => {
    data = require("./brand-icons.json") as BrandData;
    for (const listener of listeners) listener();
  }, 50);
}

function slugFor(host: string, loaded: BrandData): string | null {
  const { icons, domains } = loaded;
  const labels = host.split(".");
  // Pinned and source domains first, stripping subdomains one at a time.
  for (let i = 0; i < labels.length - 1; i++) {
    const slug = domains[labels.slice(i).join(".")];
    if (slug) return slug;
  }
  // Then the brand name as a label: github.com, amazon.co.uk, brand.in.
  for (let i = 0; i < labels.length - 1; i++) {
    const rest = labels.slice(i + 1).join(".");
    const label = labels[i] ?? "";
    const plainTld = GUESS_TLDS.has(rest);
    const countryTld = /^(co|com)\.[a-z]{2}$/.test(rest);
    if (
      label.length >= 3 &&
      (plainTld || countryTld) &&
      !SHARED_HOSTS.has(labels.slice(i).join(".")) &&
      icons[label]
    ) {
      return label;
    }
  }
  return null;
}

/** The brand icon with this simple-icons slug, or null (also before the data is loaded). */
export function brandIconBySlug(slug: string): BrandIcon | null {
  const entry = data?.icons[slug];
  return entry ? { hex: entry[0], path: entry[1] } : null;
}

/** The brand icon for a host such as console.aws.amazon.com, or null. */
export function brandIconForHost(host: string): BrandIcon | null {
  if (!data) return null;
  const cached = memo.get(host);
  if (cached !== undefined) return cached;
  const slug = slugFor(host, data);
  const entry = slug ? data.icons[slug] : undefined;
  const found = entry ? { hex: entry[0], path: entry[1] } : null;
  memo.set(host, found);
  return found;
}
