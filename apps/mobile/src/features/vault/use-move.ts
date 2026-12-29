import { useRouter } from "expo-router";
import { useCallback } from "react";
import type { MoveItem } from "../../lib/move-plan";
import type { ListItem } from "../../lib/vault-list";
import { setMoveDraft } from "./move-draft";
import type { Selection } from "./use-selection";

/**
 * Opens the Move screen with the picked rows of a vault list.
 * `base` is the folder the list shows, "" for the vault root.
 */
export function useMove(items: ListItem[], selection: Selection, base: string) {
  const router = useRouter();
  const { picked, clear } = selection;
  return useCallback(() => {
    const moving: MoveItem[] = [];
    for (const item of items) {
      if (!picked.has(item.key)) continue;
      if (item.type === "entry") {
        moving.push({ kind: "entry", path: item.entry.path });
      } else if (item.type === "folder") {
        moving.push({ kind: "folder", path: item.path });
      }
    }
    setMoveDraft({ items: moving, base, onMoved: clear });
    router.push("/vault/move");
  }, [items, picked, clear, base, router]);
}
