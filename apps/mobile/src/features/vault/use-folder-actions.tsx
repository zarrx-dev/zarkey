import { useState } from "react";
import { useVault } from "../../lib/vault";
import type { ListItem } from "../../lib/vault-list";
import { setArrival } from "./arrival";
import { FolderNameDialog } from "./folder-name-dialog";
import { setMoveNotice } from "./move-notice";
import type { Selection } from "./use-selection";

/**
 * New folder, Rename folder and Remove empty folder of a vault screen. `base` is
 * the folder the screen shows; `onCreated` is called with a new folder.
 */
export function useFolderActions(
  items: ListItem[],
  selection: Selection,
  base: string,
  onCreated?: (path: string) => void,
) {
  const vault = useVault();
  const [creating, setCreating] = useState(false);
  const [renaming, setRenaming] = useState<string | null>(null);

  // The one picked row, when it is a folder.
  const only =
    selection.picked.size === 1
      ? items.find(
          (item) => item.type === "folder" && selection.picked.has(item.key),
        )
      : undefined;
  const folder = only?.type === "folder" ? only : null;

  return {
    /** One of the dialogs is up. */
    open: creating || renaming !== null,
    newFolder: () => setCreating(true),
    rename: folder ? () => setRenaming(folder.path) : undefined,
    remove:
      folder?.entries === 0
        ? () => {
            if (!vault.removeLocalFolder(folder.path)) return;
            selection.clear();
            setMoveNotice({ text: "Empty folder removed", alert: false });
          }
        : undefined,
    dialogs: (
      <>
        <FolderNameDialog
          visible={creating}
          parent={base}
          onClose={() => setCreating(false)}
          onCreated={onCreated ?? ((path) => setArrival("grow", base, [path]))}
        />
        <FolderNameDialog
          visible={renaming !== null}
          folder={renaming ?? undefined}
          onClose={() => setRenaming(null)}
          onRenamed={(target, record) => {
            selection.clear();
            setArrival("glow", base, [target]);
            setMoveNotice({
              text: `Renamed to ${target.slice(target.lastIndexOf("/") + 1)}`,
              alert: false,
              undo: { record, from: base, to: target },
            });
          }}
        />
      </>
    ),
  };
}
