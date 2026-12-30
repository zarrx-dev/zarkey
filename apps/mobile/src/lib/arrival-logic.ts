/** Which rows of a list are new, after a move, a rename or a new folder. */
import { isWithin } from "./local-folders-logic";
import type { ListItem } from "./vault-list";

/** "land" drops in with a highlight, "glow" is the highlight only, "grow" opens up. */
export type ArrivalKind = "land" | "glow" | "grow";

/**
 * Whether the row stands for one of `paths`: it is that path, lies beneath it,
 * or is a folder that now holds it.
 */
export function isArrival(item: ListItem, paths: string[]): boolean {
  if (item.type === "header") return false;
  if (item.type === "entry") {
    return paths.some((path) => isWithin(item.entry.path, path));
  }
  return paths.some(
    (path) => isWithin(item.path, path) || isWithin(path, item.path),
  );
}
