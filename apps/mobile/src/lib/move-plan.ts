import { looksLikeSite } from "./entry-path";
import { isWithin, renameFolders } from "./local-folders-logic";
import type { SameRecipients } from "./recipients";

/** A row picked for moving: an entry, or a folder with everything under it. */
export type MoveItem = { kind: "entry" | "folder"; path: string };

export type Move = { from: string; to: string };

export type SkipReason = "exists" | "same" | "inside" | "recipients";

export type PlanItem = {
  item: MoveItem;
  /** Entry renames; none for a folder that holds no entry. */
  moves: Move[];
  /** Where a folder item itself goes, to rename local folders with it. */
  folder?: Move;
  /** An entry's parent folder moves along with it. */
  withParent?: boolean;
};

export type MovePlan = {
  /** One per item that will move, in the order picked. */
  items: PlanItem[];
  skipped: { item: MoveItem; target: string; reason: SkipReason }[];
};

export type MoveOptions = {
  /** The folder the user has open, "" at the top. */
  base?: string;
  /** Empty folders kept on the phone. */
  localFolders?: string[];
  /** Left out: any two paths have the same recipients. */
  sameRecipients?: SameRecipients;
};

function lastSegment(path: string): string {
  return path.slice(path.lastIndexOf("/") + 1);
}

function join(...parts: string[]): string {
  return parts.filter((part) => part.length > 0).join("/");
}

function parentOf(path: string): string {
  return path.slice(0, Math.max(path.lastIndexOf("/"), 0));
}

/** How many entries each directory holds at any depth, by lower-case path. */
function entriesPerFolder(paths: string[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const path of paths) {
    let folder = parentOf(path.toLowerCase());
    while (folder) {
      counts.set(folder, (counts.get(folder) ?? 0) + 1);
      folder = parentOf(folder);
    }
  }
  return counts;
}

/** Whether every entry keeps its recipients. */
export function keepsRecipients(
  moves: Move[],
  sameRecipients: SameRecipients,
): boolean {
  return moves.every((move) => sameRecipients(move.from, move.to));
}

/**
 * Where each picked item goes when moved into `target` (empty for the top level).
 * An entry keeps its file name, and its direct parent folder comes along when the
 * parent looks like a site (github.com/alex moved to work is work/github.com/alex),
 * or when the parent holds only this entry, as the two show as one row. The second
 * does not apply to `base`, the folder the user has open. A site parent is not
 * repeated when `target` has its name anywhere; the other kind when `target` ends
 * with its name, or is that folder or inside it. Otherwise only the file name moves.
 * A folder keeps its own name and everything under it: homelab with homelab/nas/a
 * moved to work gives work/homelab/nas/a. One without entries only moves when
 * nothing is at its new path.
 * An item is skipped, as a whole, when a target path already exists (also one taken
 * earlier in the same move), when it would not change place, or when a folder would
 * go into itself, or when an entry would get other recipients.
 * `existing` is every entry path of the vault; paths compare without case.
 */
export function planMove(
  items: MoveItem[],
  target: string,
  existing: string[],
  { base = "", localFolders = [], sameRecipients }: MoveOptions = {},
): MovePlan {
  const taken = new Set(existing.map((path) => path.toLowerCase()));
  const counts = entriesPerFolder(existing);
  const open = base.toLowerCase();
  const segments = target.toLowerCase().split("/");
  let local = localFolders;
  const comesAlong = (folder: string): boolean => {
    const parent = lastSegment(folder).toLowerCase();
    if (!parent) return false;
    if (looksLikeSite(parent)) return !segments.includes(parent);
    return (
      folder.toLowerCase() !== open &&
      counts.get(folder.toLowerCase()) === 1 &&
      segments.at(-1) !== parent &&
      !isWithin(target, folder)
    );
  };
  const plan: MovePlan = { items: [], skipped: [] };
  for (const item of items) {
    const name = lastSegment(item.path);
    const folder = parentOf(item.path);
    const withParent = item.kind === "entry" && comesAlong(folder);
    const root = join(target, withParent ? lastSegment(folder) : "", name);
    const moves: Move[] =
      item.kind === "entry"
        ? [{ from: item.path, to: root }]
        : existing
            .filter((path) => path.startsWith(`${item.path}/`))
            .map((path) => ({
              from: path,
              to: root + path.slice(item.path.length),
            }));
    if (
      item.kind === "folder" &&
      (target === item.path || target.startsWith(`${item.path}/`))
    ) {
      plan.skipped.push({ item, target: root, reason: "inside" });
      continue;
    }
    const empty = moves.length === 0;
    const unchanged = empty
      ? root.toLowerCase() === item.path.toLowerCase() ||
        !local.some((other) => isWithin(other, item.path))
      : moves.every((move) => move.from === move.to);
    if (unchanged) {
      plan.skipped.push({ item, target: root, reason: "same" });
      continue;
    }
    let clash = moves.find((move) => taken.has(move.to.toLowerCase()))?.to;
    if (empty && [...taken, ...local].some((other) => isWithin(other, root))) {
      clash = root;
    }
    if (clash) {
      plan.skipped.push({ item, target: clash, reason: "exists" });
      continue;
    }
    if (sameRecipients && !keepsRecipients(moves, sameRecipients)) {
      plan.skipped.push({ item, target: root, reason: "recipients" });
      continue;
    }
    for (const move of moves) {
      taken.delete(move.from.toLowerCase());
      taken.add(move.to.toLowerCase());
    }
    if (item.kind === "entry") {
      plan.items.push({ item, moves, withParent });
      continue;
    }
    local = renameFolders(local, item.path, root);
    plan.items.push({ item, moves, folder: { from: item.path, to: root } });
  }
  return plan;
}

/**
 * Folders the moves leave without any entry, to be kept as local folders. Pass the
 * items that were carried out. A parent that came along with its entry counts as
 * part of the row, and a site folder is never kept empty: the folder above is the
 * one reported.
 */
export function emptiedFolders(
  items: PlanItem[],
  existingBefore: string[],
): string[] {
  const after = new Set(existingBefore.map((path) => path.toLowerCase()));
  const left = new Map<string, string>();
  for (const { item, moves, withParent } of items) {
    for (const move of moves) {
      after.delete(move.from.toLowerCase());
    }
    let folder = parentOf(item.path);
    if (withParent) folder = parentOf(folder);
    while (folder && looksLikeSite(lastSegment(folder))) {
      folder = parentOf(folder);
    }
    if (folder) left.set(folder.toLowerCase(), folder);
  }
  for (const { moves } of items) {
    for (const move of moves) after.add(move.to.toLowerCase());
  }
  const counts = entriesPerFolder([...after]);
  // A folder that was moved away, or sat inside one, was not left behind.
  const gone = items.flatMap(({ folder }) => (folder ? [folder.from] : []));
  const empty = [...left].filter(
    ([lower]) =>
      !counts.has(lower) && !gone.some((from) => isWithin(lower, from)),
  );
  // An empty parent follows from the folder inside it.
  return empty
    .filter(
      ([lower]) => !empty.some(([other]) => other.startsWith(`${lower}/`)),
    )
    .map(([, folder]) => folder);
}

/**
 * The local folders once `items` were carried out: moved folders renamed and
 * emptied ones kept. Not yet tidied.
 */
export function foldersAfterMove(
  localFolders: string[],
  items: PlanItem[],
  existingBefore: string[],
): string[] {
  const renamed = items.reduce(
    (folders, { folder }) =>
      folder ? renameFolders(folders, folder.from, folder.to) : folders,
    localFolders,
  );
  return [...renamed, ...emptiedFolders(items, existingBefore)];
}

export type NameProblem = "empty" | "slash" | "invalid" | "exists";

/** Why `name` cannot name the folder at `join(parent, name)`, or null. */
function nameProblem(
  parent: string,
  name: string,
  existing: string[],
  localFolders: string[],
  renaming?: string,
): NameProblem | null {
  if (!name) return "empty";
  if (/[/\\]/.test(name)) return "slash";
  if (name.startsWith(".")) return "invalid";
  const target = join(parent, name);
  const lower = target.toLowerCase();
  // A change of case only meets the folder itself; only another exact spelling clashes.
  if (renaming?.toLowerCase() === lower) {
    const clash = existing.some(
      (path) => path === target || path.startsWith(`${target}/`),
    );
    return clash ? "exists" : null;
  }
  const covers = (path: string) => {
    const other = path.toLowerCase();
    return other === lower || other.startsWith(`${lower}/`);
  };
  return existing.some(covers) || localFolders.some(covers) ? "exists" : null;
}

/** Why a new folder `name` cannot be made inside `parent`, or null when it can. */
export function checkFolderName(
  parent: string,
  name: string,
  existing: string[],
  localFolders: string[] = [],
): NameProblem | null {
  return nameProblem(parent, name.trim(), existing, localFolders);
}

export type RenamePlan =
  | { ok: true; target: string; moves: Move[] }
  | { ok: false; reason: NameProblem | "same" | "recipients" };

/** Renames the last segment of `folder`. Local folders are renamed by the caller. */
export function planRename(
  folder: string,
  name: string,
  existing: string[],
  localFolders: string[] = [],
  sameRecipients?: SameRecipients,
): RenamePlan {
  const trimmed = name.trim();
  if (trimmed === lastSegment(folder)) return { ok: false, reason: "same" };
  const parent = parentOf(folder);
  const reason = nameProblem(parent, trimmed, existing, localFolders, folder);
  if (reason) return { ok: false, reason };
  const target = join(parent, trimmed);
  const moves = existing
    .filter((path) => path.startsWith(`${folder}/`))
    .map((path) => ({ from: path, to: target + path.slice(folder.length) }));
  if (sameRecipients && !keepsRecipients(moves, sameRecipients)) {
    return { ok: false, reason: "recipients" };
  }
  return { ok: true, target, moves };
}

/** The moves that take everything back, last first. */
export function undoMoves(moves: Move[]): Move[] {
  return moves.map(({ from, to }) => ({ from: to, to: from })).reverse();
}

/**
 * The undo of `moves` against the vault as it is now. A move is left out when its
 * entry is gone, when its old path has been taken since, or when it would get other
 * recipients.
 */
export function planUndo(
  moves: Move[],
  existingNow: string[],
  sameRecipients?: SameRecipients,
): { moves: Move[]; skipped: number } {
  const present = new Set(existingNow);
  const taken = new Set(existingNow.map((path) => path.toLowerCase()));
  const undo: Move[] = [];
  for (const move of undoMoves(moves)) {
    const from = move.from.toLowerCase();
    const to = move.to.toLowerCase();
    if (
      !present.has(move.from) ||
      present.has(move.to) ||
      (from !== to && taken.has(to)) ||
      (sameRecipients && !sameRecipients(move.from, move.to))
    ) {
      continue;
    }
    present.delete(move.from);
    present.add(move.to);
    taken.delete(from);
    taken.add(to);
    undo.push(move);
  }
  return { moves: undo, skipped: moves.length - undo.length };
}

/**
 * The snackbar text after a move; `skipped` counts items left where they were, and
 * `otherKeys` those of them left because of their recipients.
 */
export function moveMessage(
  moved: number,
  target: string,
  skipped: number,
  firstClash: string | null,
  otherKeys = 0,
): string {
  const items = moved === 1 ? "1 item" : `${moved} items`;
  if (skipped === 0) {
    return `Moved ${items} to ${target || "the top level"}.`;
  }
  if (moved === 0 && otherKeys === skipped) {
    return "Not moved. That folder uses different keys.";
  }
  if (skipped === 1 && otherKeys === 1) {
    return `Moved ${moved}. 1 skipped: that folder uses different keys.`;
  }
  if (skipped === 1 && firstClash) {
    return `Moved ${moved}. 1 skipped: ${firstClash} already exists.`;
  }
  return `Moved ${moved}. ${skipped} skipped.`;
}
