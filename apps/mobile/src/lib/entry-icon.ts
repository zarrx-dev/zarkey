import { siteSegment } from "./entry-path";

/**
 * What an entry offers for finding its icon. The vault list only knows the path; the entry
 * screen can add the decrypted `url` and `app` fields.
 */
export type EntryIconSource = {
  /** Full path in the store, for example github.com/alex-dev. */
  path: string;
  /** The entry's url field, for example https://github.com/login or androidapp://com.example. */
  url?: string;
  /** The entry's app field: an Android package name such as com.example.app. */
  app?: string;
};

const PACKAGE_NAME = /^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z0-9_]+)+$/;
const HOST = /^[a-z0-9-]+(\.[a-z0-9-]+)+$/;

/** Reverse-domain prefixes that mark a path title as a package name, as in com.example.app. */
const PACKAGE_PREFIXES = new Set([
  "com",
  "org",
  "net",
  "io",
  "in",
  "app",
  "dev",
  "de",
  "fr",
  "uk",
  "us",
  "co",
  "me",
  "ai",
  "tv",
  "eu",
  "jp",
  "cn",
  "ru",
  "br",
  "au",
  "ca",
  "nl",
  "se",
]);

const ANDROID_APP_URL = /^androidapp:\/\/([^/?#\s]+)/i;

function asPackage(value: string | undefined): string | null {
  const text = value?.trim();
  return text && PACKAGE_NAME.test(text) ? text : null;
}

/**
 * The Android package an entry is tied to, or null. In order: an `app` field, a `url` of the
 * form androidapp://<package>, then a first path folder that is itself a package name
 * (androidapp://<package> or a name like com.example.app with at least three parts).
 */
export function entryPackage(source: EntryIconSource): string | null {
  const fromField = asPackage(source.app);
  if (fromField) return fromField;
  const fromUrl = ANDROID_APP_URL.exec(source.url?.trim() ?? "");
  if (fromUrl) return asPackage(fromUrl[1]);

  const title = siteSegment(source.path).trim();
  const fromTitle = ANDROID_APP_URL.exec(title);
  if (fromTitle) return asPackage(fromTitle[1]);
  const parts = title.split(".");
  const first = parts[0]?.toLowerCase();
  if (parts.length >= 3 && first && PACKAGE_PREFIXES.has(first)) {
    return asPackage(title);
  }
  return null;
}

function hostOf(value: string | undefined): string | null {
  const text = value?.trim().toLowerCase();
  if (!text) return null;
  if (text.startsWith("androidapp://")) return null;
  const withoutScheme = text.replace(/^[a-z][a-z0-9+.-]*:\/\//, "");
  const host = withoutScheme.split(/[/?#]/)[0]?.split("@").pop() ?? "";
  const bare = host.replace(/:\d+$/, "").replace(/^www\./, "");
  return HOST.test(bare) ? bare : null;
}

/** Hosts the entry points at, most specific first: the url field, then a domain-like title. */
export function entryHosts(source: EntryIconSource): string[] {
  const hosts: string[] = [];
  const fromUrl = hostOf(source.url);
  if (fromUrl) hosts.push(fromUrl);
  const fromTitle = hostOf(siteSegment(source.path));
  if (fromTitle && !hosts.includes(fromTitle)) hosts.push(fromTitle);
  return hosts;
}
