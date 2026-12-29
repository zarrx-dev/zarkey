/** Folders kept on the phone only, as full paths. Paths compare without case. */

/** Whether `path` is `folder` or lies beneath it. */
export function isWithin(path: string, folder: string): boolean {
  const lower = path.toLowerCase();
  const root = folder.toLowerCase();
  return lower === root || lower.startsWith(`${root}/`);
}

/** Lower-case form of every folder above each path. */
function ancestors(paths: string[]): Set<string> {
  const found = new Set<string>();
  for (const path of paths) {
    const parts = path.toLowerCase().split("/");
    for (let i = 1; i < parts.length; i++) {
      found.add(parts.slice(0, i).join("/"));
    }
  }
  return found;
}

/**
 * Drops repeats, folders that now hold an entry, and folders that are only the
 * parent of another listed folder. Sorted.
 */
export function tidyFolders(folders: string[], entryPaths: string[]): string[] {
  const unique = new Map<string, string>();
  for (const folder of folders) {
    const lower = folder.toLowerCase();
    if (folder && !unique.has(lower)) unique.set(lower, folder);
  }
  const filled = ancestors(entryPaths);
  const parents = ancestors([...unique.values()]);
  return [...unique]
    .filter(([lower]) => !filled.has(lower) && !parents.has(lower))
    .map(([, folder]) => folder)
    .sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base" }));
}

/** Rewrites `from` and everything beneath it to `to`. */
export function renameFolders(
  folders: string[],
  from: string,
  to: string,
): string[] {
  return folders.map((folder) =>
    isWithin(folder, from) ? to + folder.slice(from.length) : folder,
  );
}

/** Whether any entry lies beneath `folder`. */
export function holdsEntry(entryPaths: string[], folder: string): boolean {
  const root = `${folder.toLowerCase()}/`;
  return entryPaths.some((path) => path.toLowerCase().startsWith(root));
}

export function sameFolders(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((folder, i) => folder === b[i]);
}

/**
 * Takes back what turned `before` into `after`, on the list as it is now, so
 * folders made or removed since stay that way. Spelling counts: a change of case
 * is taken back too.
 */
export function revertFolders(
  current: string[],
  before: string[],
  after: string[],
): string[] {
  const added = new Set(after.filter((folder) => !before.includes(folder)));
  const removed = before.filter((folder) => !after.includes(folder));
  return [...current.filter((folder) => !added.has(folder)), ...removed];
}

/** Removes `path` and everything beneath it. Its parent stays listed. */
export function removeFolder(folders: string[], path: string): string[] {
  const kept = folders.filter((folder) => !isWithin(folder, path));
  const removed = folders.find((folder) => isWithin(folder, path));
  if (removed === undefined) return kept;
  const parent = removed.slice(0, Math.max(path.lastIndexOf("/"), 0));
  if (parent && !kept.some((folder) => isWithin(folder, parent))) {
    kept.push(parent);
  }
  return kept;
}
