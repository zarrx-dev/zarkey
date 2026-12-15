import type { SiteTileKind } from "../components/site-tile";

/** How an entry path is shown in lists and on the detail screen. */
export type EntryDisplay = {
  /** Full path in the store, for example github.com/alex-dev. */
  path: string;
  /** The site: second-to-last segment, for example github.com. */
  title: string;
  /** Last segment, for example alex-dev. Empty for a top-level entry. */
  name: string;
  /** Folders above the site joined with "/", for example work. Empty when none. */
  group: string;
  /** Secondary line of a list row, for example "alex-dev, login". */
  sub: string;
  kind: SiteTileKind;
  letters: string;
};

type FolderKind = Exclude<SiteTileKind, "globe" | "vault" | "laptop" | "key">;

/** Folders named for a type of entry, and the kind each one stands for. */
const TYPE_FOLDERS: Record<string, FolderKind> = {
  wifi: "wifi",
  "wi-fi": "wifi",
  bank: "bank",
  banks: "bank",
  card: "card",
  cards: "card",
  notes: "note",
  servers: "server",
  server: "server",
  ssh: "server",
  api: "api",
  ids: "id",
  id: "id",
  finance: "card",
};

/** Type folders that are skipped when picking the title; `finance` only sets a kind. */
const SKIPPED_FOLDERS = new Set([
  "wifi",
  "wi-fi",
  "bank",
  "banks",
  "card",
  "cards",
  "notes",
  "servers",
  "server",
  "ssh",
  "api",
  "ids",
  "id",
]);

function kindOf(folder: string): FolderKind | "login" {
  return TYPE_FOLDERS[folder.toLowerCase()] ?? "login";
}

/** Whether the entry sits directly in a type folder, as in bank/hdfc-millennia. */
function inTypeFolder(parts: string[]): boolean {
  if (parts.length < 2) return false;
  return SKIPPED_FOLDERS.has((parts[parts.length - 2] ?? "").toLowerCase());
}

const SITE_LIKE = /^[A-Za-z0-9_-]+(\.[A-Za-z0-9_-]+)*\.[A-Za-z]{2,}$/;

/** Whether a path segment looks like a website or an Android package name. */
export function looksLikeSite(segment: string): boolean {
  return SITE_LIKE.test(segment);
}

/** How a path splits into title, name and the folders shown after the name. */
export type EntryLayout = {
  /** Index of the title segment. */
  titleIndex: number;
  /** The entry sits directly in a type folder and has no name. */
  typed: boolean;
  /** Indexes of the folder segments shown after the name, in path order. */
  groupIndexes: number[];
};

/** Whether a folder segment is a type folder such as bank or wifi. */
export function isTypeFolder(segment: string): boolean {
  return SKIPPED_FOLDERS.has(segment.toLowerCase());
}

/** Index of the last folder segment that looks like a website or app, or -1 when none does. */
export function siteIndex(parts: string[]): number {
  for (let i = parts.length - 2; i >= 0; i--) {
    if (looksLikeSite(parts[i] ?? "")) return i;
  }
  return -1;
}

export function entryLayout(parts: string[]): EntryLayout {
  const last = parts.length - 1;
  if (parts.length === 1) {
    return { titleIndex: 0, typed: false, groupIndexes: [] };
  }
  // The last folder that looks like a website is the title.
  const site = siteIndex(parts);
  if (site >= 0) {
    const groupIndexes: number[] = [];
    for (let i = 0; i < last; i++) {
      if (i === site) continue;
      if (SKIPPED_FOLDERS.has((parts[i] ?? "").toLowerCase())) continue;
      groupIndexes.push(i);
    }
    return { titleIndex: site, typed: false, groupIndexes };
  }
  const typed = inTypeFolder(parts);
  const groupIndexes: number[] = [];
  for (let i = 0; i < last - 1; i++) groupIndexes.push(i);
  return { titleIndex: typed ? last : last - 1, typed, groupIndexes };
}

/**
 * The site segment of a path: the last folder that looks like a website, else the
 * second-to-last segment, or the only one. A type folder is skipped, so bank/hdfc-millennia gives
 * hdfc-millennia.
 */
export function siteSegment(path: string): string {
  const parts = path.split("/");
  return parts[entryLayout(parts).titleIndex] ?? path;
}

export function describeEntry(path: string): EntryDisplay {
  const parts = path.split("/");
  const layout = entryLayout(parts);
  const title = parts[layout.titleIndex] ?? path;
  const name = parts.length === 1 || layout.typed ? "" : (parts.at(-1) ?? "");
  const group = layout.groupIndexes.map((i) => parts[i]).join("/");
  const folders = parts.length === 1 ? [title] : parts.slice(0, -1);
  // The nearest type folder decides the kind.
  const kind: SiteTileKind =
    [...folders]
      .reverse()
      .map(kindOf)
      .find((found) => found !== "login") ?? "login";
  const typed = layout.typed;
  let sub: string;
  if (typed) {
    sub = group ? `${kind}, ${group}` : kind;
  } else if (group) {
    sub = name ? `${name}, ${group}` : group;
  } else {
    // The kind shows only for other types than login, and only when nothing else would show.
    sub = name || (kind === "login" ? "" : kind);
  }
  const letters = title
    .replace(/[^a-zA-Z0-9]/g, "")
    .slice(0, 2)
    .toLowerCase();
  return { path, title, name, group, sub, kind, letters };
}

/** Sort by title, then name, then group, without case. */
export function compareEntries(a: EntryDisplay, b: EntryDisplay): number {
  const opts = { sensitivity: "base" } as const;
  return (
    a.title.localeCompare(b.title, undefined, opts) ||
    a.name.localeCompare(b.name, undefined, opts) ||
    a.group.localeCompare(b.group, undefined, opts)
  );
}

/** Trim, drop empty segments and surrounding slashes. */
export function normalizeEntryPath(input: string): string {
  return input
    .split("/")
    .map((part) => part.trim())
    .filter((part) => part.length > 0)
    .join("/");
}
