/** The list of recently opened entries: paths, newest first, no repeats. */
import type { EntryDisplay } from "./entry-path";

export const RECENT_MAX = 5;

function unique(paths: string[]): string[] {
  return [...new Set(paths)];
}

export function addRecent(list: string[], path: string): string[] {
  return unique([path, ...list]).slice(0, RECENT_MAX);
}

/** Carries the paths along with entry renames, applied in order. */
export function renameRecent(
  list: string[],
  moves: { from: string; to: string }[],
): string[] {
  const renamed = moves.reduce(
    (paths, { from, to }) => paths.map((path) => (path === from ? to : path)),
    list,
  );
  return unique(renamed);
}

export function dropRecent(list: string[], path: string): string[] {
  return list.filter((other) => other !== path);
}

/** The listed entries that still exist, in the order of the list. */
export function existingRecent(
  list: string[],
  entries: EntryDisplay[],
): EntryDisplay[] {
  const byPath = new Map(entries.map((entry) => [entry.path, entry]));
  return list.flatMap((path) => byPath.get(path) ?? []);
}
