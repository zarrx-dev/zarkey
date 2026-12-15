import { looksLikeSite, siteIndex } from "./entry-path";

/** The website segment of an entry path, or null; the same rule as the Kotlin `EntryMatcher`. */
function websiteOf(path: string): string | null {
  const parts = path.split("/");
  if (parts.length === 1) {
    const only = parts[0] ?? "";
    return looksLikeSite(only) ? only : null;
  }
  const index = siteIndex(parts);
  return index >= 0 ? (parts[index] ?? null) : null;
}

function bare(host: string): string {
  return host
    .trim()
    .replace(/\.+$/, "")
    .toLowerCase()
    .replace(/^www\./, "");
}

/** Whether `domain` is the site or one of its subdomains: accounts.google.com matches google.com. */
export function matchesDomain(domain: string, site: string): boolean {
  const d = bare(domain);
  const s = bare(site);
  if (d === "" || s === "") return false;
  return d === s || d.endsWith(`.${s}`);
}

/** Entry paths whose website matches the domain, in path order. */
export function matchDomain(domain: string, paths: string[]): string[] {
  return paths
    .filter((path) => {
      const site = websiteOf(path);
      return site !== null && matchesDomain(domain, site);
    })
    .sort();
}

/** The host of a request's origin, or null when it is not a web address. */
export function hostOfOrigin(origin: string): string | null {
  try {
    const host = new URL(origin).hostname;
    return host === "" ? null : host;
  } catch {
    return null;
  }
}
