import type { EntryDisplay } from "./entry-path";
import {
  directories,
  type EntryItem,
  type FolderItem,
  flatText,
  type ListItem,
} from "./vault-list";

type SearchInput = {
  entries: EntryDisplay[];
  localFolders?: string[];
  query: string;
  /** Folder the search was opened in, "" at the top. */
  base: string;
  /** App name shown for a path, when there is one. */
  labelOf?: (path: string) => string | null;
};

export type SearchResult = {
  here: ListItem[];
  elsewhere: ListItem[];
  count: number;
};

type Draft =
  | Omit<EntryItem, "index" | "count">
  | Omit<FolderItem, "index" | "count">;

const collator = new Intl.Collator(undefined, { sensitivity: "base" });

/** Gives each draft its place in one rounded card. */
function card(drafts: Draft[]): ListItem[] {
  const count = drafts.length;
  return drafts.map(
    (draft, index) => ({ ...draft, index, count }) as EntryItem | FolderItem,
  );
}

/** The result as one list, with its labels. Empty when nothing matched. */
export function searchItems(result: SearchResult, base: string): ListItem[] {
  const { here, elsewhere, count } = result;
  if (count === 0) return [];
  const label = (text: string): ListItem => ({
    type: "header",
    key: `header:${text}`,
    text,
  });
  if (!base) {
    return [label(count === 1 ? "1 result" : `${count} results`), ...here];
  }
  const name = base.slice(base.lastIndexOf("/") + 1);
  if (here.length === 0) {
    return [label(`Nothing in ${name}, elsewhere`), ...elsewhere];
  }
  return [
    label(`In ${name}`),
    ...here,
    ...(elsewhere.length > 0 ? [label("Elsewhere"), ...elsewhere] : []),
  ];
}

/** Folders, then entries, that contain every word of the query. */
export function searchVault({
  entries,
  localFolders = [],
  query,
  base,
  labelOf,
}: SearchInput): SearchResult {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return { here: [], elsewhere: [], count: 0 };

  const folders: Omit<FolderItem, "index" | "count">[] = [];
  for (const [path, directory] of directories(entries, localFolders)) {
    // The open folder is where the user already is.
    if (!directory.isFolder || path === base) continue;
    const lower = path.toLowerCase();
    const cut = path.lastIndexOf("/");
    const name = path.slice(cut + 1);
    const own = name.toLowerCase();
    if (
      !words.every((word) => lower.includes(word)) ||
      !words.some((word) => own.includes(word))
    ) {
      continue;
    }
    folders.push({
      type: "folder",
      key: `folder:${path}`,
      name,
      path,
      entries: directory.entries,
      where: cut < 0 ? "" : path.slice(0, cut),
    });
  }
  folders.sort(
    (a, b) =>
      collator.compare(a.name, b.name) || collator.compare(a.path, b.path),
  );

  const matches: Omit<EntryItem, "index" | "count">[] = [];
  for (const entry of entries) {
    const path = entry.path.toLowerCase();
    const label = labelOf?.(entry.path)?.toLowerCase() ?? "";
    if (!words.every((word) => path.includes(word) || label.includes(word))) {
      continue;
    }
    matches.push({
      type: "entry",
      key: entry.path,
      entry,
      ...flatText(entry),
      base: "",
    });
  }

  const here: Draft[] = [];
  const elsewhere: Draft[] = [];
  for (const draft of [...folders, ...matches]) {
    const path = draft.type === "folder" ? draft.path : draft.entry.path;
    const inside = !base || path.startsWith(`${base}/`);
    (inside ? here : elsewhere).push(draft);
  }
  return {
    here: card(here),
    elsewhere: card(elsewhere),
    count: here.length + elsewhere.length,
  };
}
