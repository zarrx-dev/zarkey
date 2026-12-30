import type { MoveItem } from "./move-plan";
import type { EntryItem, FolderItem, ListItem } from "./vault-list";

/** The list of the Move screen: a folder's rows without the folders being moved. */
export function moveList(items: ListItem[], moving: MoveItem[]): ListItem[] {
  const hidden = new Set(
    moving.filter((item) => item.kind === "folder").map((item) => item.path),
  );
  const rows = items.filter(
    (item): item is EntryItem | FolderItem =>
      item.type !== "header" &&
      !(item.type === "folder" && hidden.has(item.path)),
  );
  return rows.map((row, index) => ({ ...row, index, count: rows.length }));
}
