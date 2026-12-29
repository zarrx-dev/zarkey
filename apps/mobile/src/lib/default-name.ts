/** The file name a new entry starts with when its username is written inside it. */
import { type EntryKind, joinPath } from "./entry-type";

const NAMES: Partial<Record<EntryKind, string>> = {
  wifi: "network",
  bank: "account",
};

/**
 * `login`, `network` or `account`, then `login-2`, `login-3` while `folder` already holds that
 * name. Case is ignored, as it is when an entry is saved.
 */
export function defaultName(
  kind: EntryKind,
  folder: string,
  paths: string[],
): string {
  const base = NAMES[kind] ?? "login";
  const taken = new Set(paths.map((path) => path.toLowerCase()));
  let name = base;
  for (let n = 2; taken.has(joinPath(folder, name).toLowerCase()); n++) {
    name = `${base}-${n}`;
  }
  return name;
}
