import {
  type EntryDisplay,
  entryLayout,
  isTypeFolder,
  siteIndex,
} from "./entry-path";

type RowPosition = {
  /** Place of the row inside its rounded card. */
  index: number;
  /** Rows in that card. */
  count: number;
};

export type EntryItem = RowPosition & {
  type: "entry";
  key: string;
  entry: EntryDisplay;
  /** Title of the row in this list. */
  title: string;
  /** Secondary line, with the folders above it left out. */
  sub: string;
  /** Folder the list is inside, "" at the top. */
  base: string;
};

export type FolderItem = RowPosition & {
  type: "folder";
  key: string;
  name: string;
  /** Full folder path, for example work/aws. */
  path: string;
  /** Entries beneath the folder, at any depth. */
  entries: number;
};

export type HeaderItem = { type: "header"; key: string; text: string };

export type ListItem = EntryItem | FolderItem | HeaderItem;

const collator = new Intl.Collator(undefined, { sensitivity: "base" });

function byName(a: string, b: string): number {
  return collator.compare(a, b);
}

/** "3 entries", "1 entry". */
export function entryCount(count: number): string {
  return count === 1 ? "1 entry" : `${count} entries`;
}

type RowText = { title: string; sub: string };

/** The row of an entry as the Flat list shows it. */
function flatText(entry: EntryDisplay): RowText {
  return { title: entry.title, sub: entry.sub };
}

/** Section a Groups entry belongs to, "" when it is loose. */
export function groupKey(path: string): string {
  const parts = path.split("/");
  if (siteIndex(parts) >= 0) {
    return entryLayout(parts)
      .groupIndexes.map((i) => parts[i])
      .join("/");
  }
  if (parts.length < 2 || isTypeFolder(parts[0] ?? "")) return "";
  return parts[0] ?? "";
}

/** Row of an entry inside the Groups section `key`. */
function groupText(entry: EntryDisplay, key: string): RowText {
  const parts = entry.path.split("/");
  if (siteIndex(parts) >= 0) {
    return { title: entry.title, sub: entry.name };
  }
  const rel = parts.slice(key.split("/").length);
  if (rel.length <= 1) return { title: rel[0] ?? entry.name, sub: "" };
  return { title: rel[0] ?? "", sub: rel.slice(1).join("/") };
}

/** Row of an entry shown inside the folder `base` (not empty). */
function folderText(entry: EntryDisplay, base: string[]): RowText {
  const parts = entry.path.split("/");
  const last = parts.length - 1;
  const site = siteIndex(parts);
  const name = parts[last] ?? "";
  if (site >= base.length - 1) {
    // The site is the folder itself or below it: it is the title, the name and other folders follow.
    const rest = parts
      .slice(base.length, last)
      .filter((p, i) => base.length + i !== site && !isTypeFolder(p))
      .join("/");
    return { title: entry.title, sub: rest ? `${name}, ${rest}` : name };
  }
  // The site is part of the folder path, or there is no site: the name is the title.
  return { title: name, sub: parts.slice(base.length, last).join("/") };
}

type Draft =
  | Omit<EntryItem, "index" | "count">
  | Omit<FolderItem, "index" | "count">;

/** Gives each draft its place in one rounded card. */
function card(drafts: Draft[]): (EntryItem | FolderItem)[] {
  const count = drafts.length;
  return drafts.map(
    (draft, index) => ({ ...draft, index, count }) as EntryItem | FolderItem,
  );
}

function entryDraft(
  entry: EntryDisplay,
  text: RowText,
  base: string,
): Omit<EntryItem, "index" | "count"> {
  return {
    type: "entry",
    key: entry.path,
    entry,
    title: text.title,
    sub: text.sub,
    base,
  };
}

/** Every entry in one card. */
export function buildFlat(entries: EntryDisplay[]): ListItem[] {
  return card(entries.map((entry) => entryDraft(entry, flatText(entry), "")));
}

/** Entries without a section first, then a header and a card for each section. */
export function buildGroups(entries: EntryDisplay[]): ListItem[] {
  const loose: EntryDisplay[] = [];
  const sections = new Map<string, EntryDisplay[]>();
  for (const entry of entries) {
    const key = groupKey(entry.path);
    if (!key) {
      loose.push(entry);
      continue;
    }
    const list = sections.get(key);
    if (list) list.push(entry);
    else sections.set(key, [entry]);
  }
  const items: ListItem[] = card(
    loose.map((entry) => entryDraft(entry, flatText(entry), "")),
  );
  for (const key of [...sections.keys()].sort(byName)) {
    items.push({ type: "header", key: `header:${key}`, text: key });
    items.push(
      ...card(
        (sections.get(key) ?? [])
          .map((entry) => entryDraft(entry, groupText(entry, key), key))
          .sort((a, b) => byName(a.title, b.title) || byName(a.sub, b.sub)),
      ),
    );
  }
  return items;
}

export type FolderCount = { path: string; entries: number };

/**
 * Every directory prefix of every entry path, at any depth, with the entries beneath it.
 * ["work/aws/prod", "work/bank"] gives work (2), work/aws (1).
 */
export function folderList(entries: EntryDisplay[]): FolderCount[] {
  const counts = new Map<string, number>();
  for (const { path } of entries) {
    const parts = path.split("/");
    for (let i = 1; i < parts.length; i++) {
      const folder = parts.slice(0, i).join("/");
      counts.set(folder, (counts.get(folder) ?? 0) + 1);
    }
  }
  return [...counts.keys()]
    .sort(byName)
    .map((path) => ({ path, entries: counts.get(path) ?? 0 }));
}

/** The folders and entries directly inside `base`, in one card. */
export function buildFolder(
  entries: EntryDisplay[],
  base: string[],
): ListItem[] {
  const prefix = base.join("/");
  const counts = new Map<string, number>();
  const deeper = new Set<string>();
  const direct: EntryDisplay[] = [];
  const under: { entry: EntryDisplay; rel: string[] }[] = [];
  for (const entry of entries) {
    if (base.length > 0 && !entry.path.startsWith(`${prefix}/`)) continue;
    under.push({ entry, rel: entry.path.split("/").slice(base.length) });
  }
  // A directory is a folder when it holds several entries or a directory of its own.
  for (const { rel } of under) {
    const name = rel[0] ?? "";
    if (rel.length < 2) continue;
    counts.set(name, (counts.get(name) ?? 0) + 1);
    if (rel.length > 2) deeper.add(name);
  }
  const folderNames = new Set<string>();
  for (const [name, count] of counts) {
    if (count > 1 || deeper.has(name)) folderNames.add(name);
  }
  for (const { entry, rel } of under) {
    if (rel.length < 2 || !folderNames.has(rel[0] ?? "")) direct.push(entry);
  }
  for (const name of [...counts.keys()]) {
    if (!folderNames.has(name)) counts.delete(name);
  }
  const folders: Draft[] = [...counts.keys()].sort(byName).map((name) => ({
    type: "folder",
    key: `folder:${[...base, name].join("/")}`,
    name,
    path: [...base, name].join("/"),
    entries: counts.get(name) ?? 0,
  }));
  // Entries held directly by the folder come before those of a single-entry sub-directory.
  const depth = (entry: EntryDisplay) => entry.path.split("/").length;
  const rows = [...direct]
    .sort((a, b) => depth(a) - depth(b))
    .map((entry) =>
      entryDraft(
        entry,
        base.length === 0 ? flatText(entry) : folderText(entry, base),
        prefix,
      ),
    );
  return card([...folders, ...rows]);
}
