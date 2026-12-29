import { useSyncExternalStore } from "react";
import { FAB_SPACE } from "../../components/fab";
import { Snackbar } from "../../components/snackbar";
import { type MoveRecord, useVault } from "../../lib/vault";
import { useGoToFolder } from "./use-go-to-folder";

type Notice = {
  text: string;
  alert: boolean;
  /** Offers Undo: what to take back, and the folders it was made from and shows in. */
  undo?: { record: MoveRecord; from: string; to: string };
} | null;

let current: Notice = null;
let timer: ReturnType<typeof setTimeout> | undefined;
const listeners = new Set<() => void>();

/** Sets the message the vault screens show after a move; it outlives the screen that made it. */
export function setMoveNotice(notice: Notice) {
  current = notice;
  // One timer here, not one per screen that shows the message.
  clearTimeout(timer);
  if (notice) {
    timer = setTimeout(() => setMoveNotice(null), notice.undo ? 6000 : 4000);
  }
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** True while a message shows. */
export function useMoveNoticeShowing(): boolean {
  return useSyncExternalStore(subscribe, () => current !== null);
}

/** Snackbar for the result of the last move. `folder` is the one the screen shows. */
export function MoveSnackbar({
  folder,
  aboveFab,
}: {
  folder: string;
  /** The screen's floating button is showing: stay above it. */
  aboveFab: boolean;
}) {
  const notice = useSyncExternalStore(subscribe, () => current);
  const { undoMove } = useVault();
  const goToFolder = useGoToFolder();
  const undo = notice?.undo;

  const run = async ({ record, from, to }: NonNullable<typeof undo>) => {
    // Gone at once, so it cannot be pressed twice.
    setMoveNotice(null);
    const { skipped } = await undoMove(record);
    setMoveNotice({
      text: skipped > 0 ? `Undone. ${skipped} skipped.` : "Undone",
      alert: skipped > 0,
    });
    if (folder === to && to !== from) goToFolder(from);
  };

  return (
    <Snackbar
      visible={notice !== null}
      text={notice?.text ?? ""}
      icon={notice?.alert ? "alert" : "check"}
      offset={aboveFab ? FAB_SPACE : 0}
      action={
        undo ? { label: "Undo", onPress: () => void run(undo) } : undefined
      }
    />
  );
}
