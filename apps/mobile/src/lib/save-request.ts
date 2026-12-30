import type { EntryView, Field } from "@zarkey/native";
import { generatedPath, leafOfUsername } from "../autofill/generated-entry";
import { defaultName } from "./default-name";
import { matchDomain, matchesDomain } from "./entry-match";
import { looksLikeSite, normalizeEntryPath, siteIndex } from "./entry-path";
import { joinPath } from "./entry-type";
import {
  isDefaultLoginName,
  isEmailAddress,
  usernameFromName,
} from "./name-username";

/** What a save request opens with: one entry to update, a list to pick from, or a new login. */
export type SaveView =
  | { view: "update"; path: string }
  | { view: "list"; paths: string[]; tagged: string | null }
  | { view: "new" };

function leafOf(path: string): string {
  return path.split("/").at(-1) ?? path;
}

/**
 * The username to write inside a new entry at `path`, or null to leave it out. An entry named for
 * its username already tells it: filling falls back to the file name.
 */
export function writtenLogin(path: string, username: string): string | null {
  const login = username.trim();
  return login && login !== leafOf(path) ? login : null;
}

/** Where a new login goes with Encrypt usernames on: the username is not part of the path. */
export function defaultLoginPath(host: string, paths: string[]): string {
  const folder = normalizeEntryPath(host);
  return joinPath(folder, defaultName("login", folder, paths));
}

/** A new login with its username inside, written as the entry form's encrypt switch writes it. */
export function namedLoginEntry(
  password: string,
  username: string,
  url: string,
  appPackage: string | null = null,
): EntryView {
  const login = username.trim();
  return {
    password,
    login: undefined,
    url: undefined,
    otpUri: undefined,
    fields: [
      ...(login ? [{ key: "username", value: login }] : []),
      { key: "url", value: url },
      ...(appPackage ? [{ key: "app", value: appPackage }] : []),
    ],
    notes: [],
    raw: "",
  };
}

/**
 * Whether a path segment is the host as a new login's path writes it, ignoring case. This finds
 * hosts that do not look like a website (192.168.1.10, localhost, [::1]), with no subdomains.
 */
function isHost(host: string, segment: string): boolean {
  return segment.toLowerCase() === normalizeEntryPath(host).toLowerCase();
}

/** Whether the entry's own name is the site, so nothing tells whose login it is. */
function namedForSite(host: string, path: string): boolean {
  const leaf = leafOf(path);
  return (
    isHost(host, leaf) || (looksLikeSite(leaf) && matchesDomain(host, leaf))
  );
}

/** The entries of the site, including those with the site only as their own name (web/site.com). */
export function siteEntries(host: string, paths: string[]): string[] {
  const inFolder = new Set(matchDomain(host, paths));
  return paths
    .filter((path) => {
      const parts = path.split("/");
      return (
        inFolder.has(path) ||
        parts.slice(0, -1).some((folder) => isHost(host, folder)) ||
        (siteIndex(parts) < 0 && namedForSite(host, path))
      );
    })
    .sort();
}

/** A new login, or an update when an entry already has the path the new login would get. */
function newOrUpdate(
  host: string,
  username: string | undefined,
  paths: string[],
): SaveView {
  const next = generatedPath(host, username, new Date()).toLowerCase();
  const taken = paths.find((path) => path.toLowerCase() === next);
  return taken ? { view: "update", path: taken } : { view: "new" };
}

/**
 * Whether the entry may be the account of `wanted` (lower case, as a file name writes it). Only
 * another email address as its name says it is not: a name like `work` or `sam` may be anyone's,
 * and `alex@mail.test` may be the account `alex` signs in to. With no username, any entry may be
 * the one.
 */
function mayBeAccount(path: string, wanted: string): boolean {
  const leaf = leafOf(path).toLowerCase();
  return (
    !wanted ||
    leaf === wanted ||
    !isEmailAddress(leaf) ||
    leaf.split("@")[0] === wanted
  );
}

/**
 * Whether a login typed into another app may already be one of the site's entries, so it must not
 * be saved unseen. `ownPath` is where it would be saved: when that is taken, saving refuses by
 * itself and the form can mark the name, so this says no.
 */
export function mayHoldLogin(
  host: string,
  username: string | null | undefined,
  ownPath: string,
  paths: string[],
): boolean {
  const own = normalizeEntryPath(ownPath).toLowerCase();
  if (paths.some((path) => path.toLowerCase() === own)) return false;
  const wanted = leafOfUsername(username).toLowerCase();
  return siteEntries(host, paths).some((path) => mayBeAccount(path, wanted));
}

/** An entry to ask about once more before its password is replaced. */
export type Doubt = {
  path: string;
  /** The entry's username, "" when nothing tells. */
  username: string;
  /** The username the browser sent, "" when it sent none. */
  sent: string;
  /** Both usernames are known and are not the same. */
  differ: boolean;
};

/**
 * Whether to ask again before replacing the password of the entry at `path`, whose text holds
 * `login`. The picker shows file names only, so this is checked once the entry is read: the
 * username differs from the one the browser sent, or one of the two is missing under a plain
 * name or the site's own, so the choice was blind. Null to go on.
 */
export function doubtAbout(
  host: string,
  path: string,
  sent: string | undefined,
  login: string | undefined,
): Doubt | null {
  const inside = login?.trim();
  // The site's own name is no username.
  const siteName = !inside && namedForSite(host, path);
  const username = inside || (siteName ? "" : usernameFromName(path));
  // A username taken from the file name is compared as a file name writes it.
  const typed = (
    inside ? (sent?.trim() ?? "") : leafOfUsername(sent)
  ).toLowerCase();
  const known = typed !== "" && username !== "";
  const differ = known && typed !== username.toLowerCase();
  const doubted = known ? differ : siteName || isDefaultLoginName(leafOf(path));
  return doubted ? { path, username, sent: sent?.trim() ?? "", differ } : null;
}

/**
 * Which view a save request opens with. `lastUsed` is the entry last sent to the site. With
 * `namesEncrypted`, or an entry whose name does not show whose it is, a username that matches no
 * file name may still be that entry's, which cannot be read before an unlock, so the owner is
 * asked.
 */
export function chooseSaveView(
  host: string,
  username: string | undefined,
  paths: string[],
  lastUsed: string | null,
  namesEncrypted = false,
): SaveView {
  const entries = siteEntries(host, paths);
  const tagged = lastUsed && entries.includes(lastUsed) ? lastUsed : null;
  const ordered = tagged
    ? [tagged, ...entries.filter((path) => path !== tagged)]
    : entries;
  const wanted = leafOfUsername(username).toLowerCase();
  if (wanted) {
    const same = ordered.filter(
      (path) => leafOf(path).toLowerCase() === wanted,
    );
    const [only] = same;
    if (only && same.length === 1) return { view: "update", path: only };
    // Two entries with that username (a login and its one-time code): the owner picks.
    if (same.length > 1) {
      const others = ordered.filter((path) => !same.includes(path));
      return { view: "list", paths: [...same, ...others], tagged };
    }
    const unclear = entries.some((path) => mayBeAccount(path, wanted));
    if (!namesEncrypted && !unclear) {
      return newOrUpdate(host, username, paths);
    }
  }
  return entries.length > 0
    ? { view: "list", paths: ordered, tagged }
    : newOrUpdate(host, username, paths);
}

function isPlainField(line: string): boolean {
  return !line.startsWith("otpauth://") && line.indexOf(": ") > 0;
}

/**
 * The entry with only its password replaced, or null when it already has that password.
 *
 * The core writes `fields`, then `otpUri`, then `notes`. So the leading `key: value` lines of the
 * stored text go back as fields and every line after them as a note, which keeps each line as it
 * was and in its place. The `app:` line stays in `fields` for the autofill index.
 *
 * A first line that is an `otpauth://` link (pass-otp makes such entries) is not a password: it is
 * kept, and the new password goes above it.
 */
export function withNewPassword(
  entry: EntryView,
  password: string,
): EntryView | null {
  if (entry.password === password) return null;
  const all = entry.raw.replace(/\n$/, "").split("\n");
  const otpFirst = /^\s*otpauth:\/\//i.test(all[0] ?? "");
  const lines = otpFirst ? all : all.slice(1);
  // After a kept one-time code every line is a note: fields would be written above it.
  const end = otpFirst ? 0 : lines.findIndex((line) => !isPlainField(line));
  const count = end < 0 ? lines.length : end;
  const fields: Field[] = lines.slice(0, count).map((line) => {
    const at = line.indexOf(": ");
    return { key: line.slice(0, at), value: line.slice(at + 2) };
  });
  const notes = lines.slice(count);
  // An app line below a note or a one-time code moves up, so the index still finds it.
  const isApp = (key: string) => key.trim().toLowerCase() === "app";
  if (!fields.some((field) => isApp(field.key))) {
    const at = notes.findIndex(
      (line) => isPlainField(line) && isApp(line.slice(0, line.indexOf(": "))),
    );
    const line = notes[at];
    if (line !== undefined) {
      const split = line.indexOf(": ");
      fields.push({
        key: line.slice(0, split),
        value: line.slice(split + 2),
      });
      notes.splice(at, 1);
    }
  }
  return {
    password,
    login: undefined,
    url: undefined,
    otpUri: undefined,
    fields,
    notes,
    raw: "",
  };
}
