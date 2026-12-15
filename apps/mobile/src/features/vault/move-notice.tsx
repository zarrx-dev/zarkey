import { useSyncExternalStore } from "react";
import { Snackbar } from "../../components/snackbar";

type Notice = { text: string; alert: boolean } | null;

let current: Notice = null;
const listeners = new Set<() => void>();

/** Sets the message the vault screens show after a move; it outlives the screen that made it. */
export function setMoveNotice(notice: Notice) {
  current = notice;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Snackbar for the result of the last move. */
export function MoveSnackbar() {
  const notice = useSyncExternalStore(subscribe, () => current);
  return (
    <Snackbar
      visible={notice !== null}
      text={notice?.text ?? ""}
      icon={notice?.alert ? "alert" : "check"}
      onDismiss={() => setMoveNotice(null)}
    />
  );
}
