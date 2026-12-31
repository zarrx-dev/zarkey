import { File } from "expo-file-system";
import { appPaths } from "./paths";

/** Time a login approved for a site stays the first choice of a code request from the same browser. */
const RECENT_LOGIN_MS = 5 * 60 * 1000;

/** In memory only: rid + site -> the entry path approved for a login, and when. */
const recentLogins = new Map<string, { path: string; at: number }>();

function siteKey(host: string): string {
  return host
    .trim()
    .toLowerCase()
    .replace(/^www\./, "");
}

function file(): File {
  return new File(`file://${appPaths.lastUsed}`);
}

function readAll(): Record<string, string> {
  try {
    const f = file();
    if (!f.exists) return {};
    const parsed: unknown = JSON.parse(f.textSync());
    if (typeof parsed !== "object" || parsed === null) return {};
    const result: Record<string, string> = {};
    for (const [key, value] of Object.entries(parsed)) {
      if (typeof value === "string") result[key] = value;
    }
    return result;
  } catch {
    return {};
  }
}

/** The entry path last sent to this site, or null. */
export function lastUsedFor(host: string): string | null {
  return readAll()[siteKey(host)] ?? null;
}

/** Remembers which entry was sent to the site. Only the path is kept. Never throws. */
export function setLastUsed(host: string, path: string): void {
  try {
    const all = readAll();
    all[siteKey(host)] = path;
    const f = file();
    f.create({ intermediates: true, overwrite: true });
    f.writeSync(JSON.stringify(all));
  } catch {
    // The list simply stays as it was.
  }
}

/** Forgets what was sent where, on disk and in memory. Never throws. */
export function forgetLastUsed(): void {
  recentLogins.clear();
  try {
    const f = file();
    if (f.exists) f.delete();
  } catch {
    // The file stays; the rest of the removal still goes on.
  }
}

/** Notes, in memory, the entry whose login was just sent to a site through a browser. */
export function noteLoginSent(rid: string, host: string, path: string): void {
  recentLogins.set(`${rid}:${siteKey(host)}`, { path, at: Date.now() });
}

/** The entry approved for a login on this site from this browser in the last 5 minutes, or null. */
export function recentLoginFor(rid: string, host: string): string | null {
  const key = `${rid}:${siteKey(host)}`;
  const found = recentLogins.get(key);
  if (!found) return null;
  if (Date.now() - found.at > RECENT_LOGIN_MS) {
    recentLogins.delete(key);
    return null;
  }
  return found.path;
}
