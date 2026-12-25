import { hasHeldPassword, setHeldChangeHook } from "./controller.ts";
import { listPending } from "./pending.ts";
import { getState } from "./state.ts";

/** An update was downloaded and waits for a safe moment to apply. */
let pending = false;
/** Popup ports that are open right now. */
let openPopups = 0;

/** Safe means: no request waiting or pairing, no held or unsaved password, no popup open. */
export async function isSafeToReload(): Promise<boolean> {
  if (openPopups > 0 || hasHeldPassword()) {
    return false;
  }
  // A reload clears session storage, and with it every unsaved password.
  if ((await listPending()).length > 0) {
    return false;
  }
  const state = await getState();
  return state.kind !== "waiting" && state.kind !== "pairing";
}

/** Reloads the extension if an update is pending and it is safe. */
export async function reloadIfSafe(): Promise<boolean> {
  if (!pending || !(await isSafeToReload())) {
    return false;
  }
  pending = false;
  chrome.runtime.reload();
  return true;
}

export function updatePending(): boolean {
  return pending;
}

/** Called when the browser has an update ready. */
export function onUpdateAvailable(): void {
  pending = true;
  void reloadIfSafe();
}

/** A popup opened: ask the browser to look for an update. A throttled answer is ignored. */
export function popupOpened(): void {
  openPopups += 1;
  try {
    // Firefox has no requestUpdateCheck and updates through its own schedule.
    if (typeof chrome.runtime.requestUpdateCheck === "function") {
      void Promise.resolve(chrome.runtime.requestUpdateCheck()).catch(() => {});
    }
  } catch {
    // Not available here: nothing to do.
  }
}

export function popupClosed(): void {
  openPopups = Math.max(0, openPopups - 1);
  void reloadIfSafe();
}

/** Wires the checks that run when a request finishes or a held password goes. */
export function watchIdle(): void {
  setHeldChangeHook(() => {
    void reloadIfSafe();
  });
  chrome.storage.onChanged.addListener((_changes, area) => {
    if (area === "session") {
      void reloadIfSafe();
    }
  });
}
