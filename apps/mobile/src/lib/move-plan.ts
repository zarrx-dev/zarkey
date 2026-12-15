/** A row picked for moving: an entry, or a folder with everything under it. */
export type MoveItem = { kind: "entry" | "folder"; path: string };

export type Move = { from: string; to: string };

export type SkipReason = "exists" | "same" | "inside";

export type MovePlan = {
  /** One list of renames per item that will move, in the order picked. */
  items: { item: MoveItem; moves: Move[] }[];
  skipped: { item: MoveItem; target: string; reason: SkipReason }[];
};

function lastSegment(path: string): string {
  return path.slice(path.lastIndexOf("/") + 1);
}

function join(...parts: string[]): string {
  return parts.filter((part) => part.length > 0).join("/");
}

/**
 * Where each picked item goes when moved into `target` (empty for the top level).
 * An entry keeps only its file name: github.com/alex moved to work is work/alex.
 * A folder keeps its own name and everything under it: homelab with homelab/nas/a
 * moved to work gives work/homelab/nas/a.
 * An item is skipped, as a whole, when a target path already exists (also one taken
 * earlier in the same move), when it would not change place, or when a folder would
 * go into itself.
 * `existing` is every entry path of the vault; paths compare without case.
 */
export function planMove(
  items: MoveItem[],
  target: string,
  existing: string[],
): MovePlan {
  const taken = new Set(existing.map((path) => path.toLowerCase()));
  const plan: MovePlan = { items: [], skipped: [] };
  for (const item of items) {
    const name = lastSegment(item.path);
    const moves: Move[] =
      item.kind === "entry"
        ? [{ from: item.path, to: join(target, name) }]
        : existing
            .filter((path) => path.startsWith(`${item.path}/`))
            .map((path) => ({
              from: path,
              to: join(target, name, path.slice(item.path.length + 1)),
            }));
    const root = join(target, name);
    if (
      item.kind === "folder" &&
      (target === item.path || target.startsWith(`${item.path}/`))
    ) {
      plan.skipped.push({ item, target: root, reason: "inside" });
      continue;
    }
    if (moves.every((move) => move.from === move.to)) {
      plan.skipped.push({ item, target: root, reason: "same" });
      continue;
    }
    const clash = moves.find((move) => taken.has(move.to.toLowerCase()));
    if (clash) {
      plan.skipped.push({ item, target: clash.to, reason: "exists" });
      continue;
    }
    for (const move of moves) {
      taken.delete(move.from.toLowerCase());
      taken.add(move.to.toLowerCase());
    }
    plan.items.push({ item, moves });
  }
  return plan;
}

/** The snackbar text after a move; `skipped` counts items left where they were. */
export function moveMessage(
  moved: number,
  target: string,
  skipped: number,
  firstClash: string | null,
): string {
  const items = moved === 1 ? "1 item" : `${moved} items`;
  if (skipped === 0) {
    return `Moved ${items} to ${target || "the top level"}.`;
  }
  if (skipped === 1 && firstClash) {
    return `Moved ${moved}. 1 skipped: ${firstClash} already exists.`;
  }
  return `Moved ${moved}. ${skipped} skipped.`;
}
