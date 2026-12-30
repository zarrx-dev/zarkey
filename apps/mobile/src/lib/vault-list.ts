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
  /** Parent folder, "" at the top. Only set where the row needs it, as in search. */
  where?: string;
};

export type HeaderItem = { type: "header"; key: string; text: string };

export type ListItem = EntryItem | FolderItem | HeaderItem;

const collator = new Intl.Collator(undefined, { sensitivity: "base" });

function byName(a: string, b: string): number {
  return collator.compare(a, b);
}

/** "3 entries", "1 entry", "Empty". */
export function entryCount(count: number): string {
  if (count === 0) return "Empty";
  return count === 1 ? "1 entry" : `${count} entries`;
}

type RowText = { title: string; sub: string };

/** The row of an entry as the Flat list shows it. */
export function flatText(entry: EntryDisplay): RowText {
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
    const rest = parts
      .slice(base.length, last)
      .filter((p, i) => base.length + i !== site && !isTypeFolder(p))
      .join("/");
    // The open folder is the site: repeating it as the title would say nothing.
    if (site === base.length - 1) {
      return {
        title: name,
        sub: rest ? `${entry.title}, ${rest}` : entry.title,
      };
    }
    // The site is below the folder: it is the title, the name and other folders follow.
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

export type Directory = {
  /** Entries beneath, at any depth. */
  entries: number;
  /** Shows as a folder row, not as the row of its only entry. */
  isFolder: boolean;
};

/**
 * Every directory of the vault by path. A directory is a folder when it holds several
 * entries, a directory of its own, or is or contains a local (empty) folder.
 * A local folder that differs only in case takes the spelling the entries use.
 */
export function directories(
  entries: EntryDisplay[],
  localFolders: string[] = [],
): Map<string, Directory> {
  const found = new Map<string, Directory>();
  const spelling = new Map<string, string>();
  const add = (path: string): Directory => {
    let directory = found.get(path);
    if (!directory) {
      directory = { entries: 0, isFolder: false };
      found.set(path, directory);
      const lower = path.toLowerCase();
      if (!spelling.has(lower)) spelling.set(lower, path);
    }
    return directory;
  };
  for (const { path } of entries) {
    const parts = path.split("/");
    let prefix = "";
    for (let i = 0; i < parts.length - 1; i++) {
      prefix = i === 0 ? (parts[0] ?? "") : `${prefix}/${parts[i]}`;
      const directory = add(prefix);
      directory.entries++;
      if (directory.entries > 1 || i < parts.length - 2) {
        directory.isFolder = true;
      }
    }
  }
  for (const folder of localFolders) {
    let prefix = "";
    for (const part of folder.split("/").filter(Boolean)) {
      const path = prefix ? `${prefix}/${part}` : part;
      prefix = found.has(path)
        ? path
        : (spelling.get(path.toLowerCase()) ?? path);
      add(prefix).isFolder = true;
    }
  }
  return found;
}

/**
 * Every directory prefix of every entry path, at any depth, with the entries beneath it.
 * ["work/aws/prod", "work/bank"] gives work (2), work/aws (1).
 * Local folders and their parents are listed too, with 0 where nothing is inside.
 */
export function folderList(
  entries: EntryDisplay[],
  localFolders: string[] = [],
): FolderCount[] {
  const found = directories(entries, localFolders);
  return [...found.keys()]
    .sort(byName)
    .map((path) => ({ path, entries: found.get(path)?.entries ?? 0 }));
}

/** The folders and entries directly inside `base`, in one card. */
export function buildFolder(
  entries: EntryDisplay[],
  base: string[],
  localFolders: string[] = [],
): ListItem[] {
  const prefix = base.join("/");
  const found = directories(entries, localFolders);
  const direct = entries.filter((entry) => {
    if (base.length > 0 && !entry.path.startsWith(`${prefix}/`)) return false;
    const rel = entry.path.split("/").slice(base.length);
    if (rel.length < 2) return true;
    return !found.get([...base, rel[0]].join("/"))?.isFolder;
  });
  const children: { name: string; path: string; entries: number }[] = [];
  for (const [path, directory] of found) {
    const cut = path.lastIndexOf("/");
    const parent = cut < 0 ? "" : path.slice(0, cut);
    if (parent !== prefix || !directory.isFolder) continue;
    children.push({
      name: path.slice(cut + 1),
      path,
      entries: directory.entries,
    });
  }
  const folders: Draft[] = children
    .sort((a, b) => byName(a.name, b.name))
    .map((child) => ({
      type: "folder",
      key: `folder:${child.path}`,
      ...child,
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
