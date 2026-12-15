import { useRouter } from "expo-router";
import { useCallback, useMemo, useState } from "react";
import { normalizeEntryPath } from "../../lib/entry-path";
import { type MoveItem, moveMessage, planMove } from "../../lib/move-plan";
import { useVault } from "../../lib/vault";
import { folderList, type ListItem } from "../../lib/vault-list";
import { setMoveNotice } from "./move-notice";
import type { Selection } from "./use-selection";

/** Title of the Path sheet while moving. */
export function moveTitle(count: number): string {
  return count === 1 ? "Move 1 item" : `Move ${count} items`;
}

/**
 * Moves the picked rows of a vault list into a folder chosen in the Path sheet.
 * `base` is the folder the screen shows, "" for the vault root.
 */
export function useMove(items: ListItem[], selection: Selection, base: string) {
  const router = useRouter();
  const vault = useVault();
  const [sheet, setSheet] = useState(false);
  const folders = useMemo(() => folderList(vault.entries), [vault.entries]);

  const run = useCallback(
    async (input: string) => {
      const target = normalizeEntryPath(input);
      const picked: MoveItem[] = [];
      for (const item of items) {
        if (!selection.picked.has(item.key)) continue;
        if (item.type === "entry") {
          picked.push({ kind: "entry", path: item.entry.path });
        } else if (item.type === "folder") {
          picked.push({ kind: "folder", path: item.path });
        }
      }
      const plan = planMove(
        picked,
        target,
        vault.entries.map((entry) => entry.path),
      );
      const results = await vault.move(plan.items.map((entry) => entry.moves));
      const moved = results.filter(Boolean).length;
      const skipped = plan.skipped.length + (results.length - moved);
      const clash = plan.skipped.find((item) => item.reason === "exists");
      setMoveNotice({
        text: moveMessage(moved, target, skipped, clash?.target ?? null),
        alert: skipped > 0,
      });
      selection.clear();
      if (moved === 0 || target === base) return;
      if (target === "") router.dismissAll();
      else router.push({ pathname: "/vault/folder", params: { path: target } });
    },
    [items, selection, vault, base, router],
  );

  return {
    sheet,
    folders,
    open: useCallback(() => setSheet(true), []),
    close: useCallback(() => setSheet(false), []),
    run,
  };
}
