import { useEffect, useSyncExternalStore } from "react";
import { AppState } from "react-native";
import {
  type AppUpdate,
  checkAppUpdate,
  completeAppUpdate,
  onAppUpdateDownloaded,
  startAppUpdate,
} from "../../../modules/zarkey-keystore";
import {
  readUpdateChoices,
  remindUpdateLater,
  skipUpdateVersion,
} from "../../lib/app-update";
import { decide, type UpdateDecision } from "../../lib/app-update-logic";

/** After finding nothing, or after Update now, stay quiet this long. */
const QUIET_MS = 6 * 60 * 60 * 1000;

type State = {
  update: AppUpdate | null;
  decision: UpdateDecision;
  /** Google's critical screen was closed or failed: the card stands in for it. */
  criticalClosed: boolean;
};

// One for the app run, so a new vault screen does not start anything over.
let state: State = { update: null, decision: "none", criticalClosed: false };
const listeners = new Set<() => void>();
let checking = false;
let flowOpen = false;
let criticalStarted = false;
let nothingAt: number | null = null;
/** When Update now last led to a flow that started or failed. */
let heldAt: number | null = null;

function set(patch: Partial<State>) {
  state = { ...state, ...patch };
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function quiet(at: number | null): boolean {
  if (at === null) return false;
  const age = Date.now() - at;
  return age >= 0 && age < QUIET_MS;
}

function judge(update: AppUpdate | null): UpdateDecision {
  const decision = decide(update, readUpdateChoices(), Date.now());
  return decision === "dialog" && quiet(heldAt) ? "none" : decision;
}

/**
 * Asks Google Play. Only an empty answer is remembered: a download can only follow an update
 * that was found, so it is looked for every time.
 */
async function check(force = false): Promise<void> {
  if (checking || flowOpen || (!force && quiet(nothingAt))) return;
  checking = true;
  try {
    const update = await checkAppUpdate();
    nothingAt = update ? null : Date.now();
    set({ update, decision: judge(update) });
  } finally {
    checking = false;
  }
}

async function updateNow(): Promise<void> {
  flowOpen = true;
  set({ decision: "none" });
  const result = await startAppUpdate("flexible");
  flowOpen = false;
  if (result === "cancelled") remindUpdateLater();
  // Failed: try again another time. Started: Google Play may still call it available while
  // the download gets going.
  else heldAt = Date.now();
  // The download may have finished before this answer came.
  if (result === "started") void check(true);
}

function later(): void {
  remindUpdateLater();
  set({ decision: "none" });
}

function skip(): void {
  if (state.update) skipUpdateVersion(state.update.versionCode);
  set({ decision: "none" });
}

async function updateCritical(): Promise<void> {
  if (flowOpen) return;
  flowOpen = true;
  const result = await startAppUpdate("immediate");
  flowOpen = false;
  if (result !== "started") set({ criticalClosed: true });
}

function restart(): void {
  void completeAppUpdate();
}

/** The app update of the vault screen; `inFront` while its top level can be seen. */
export function useAppUpdate(inFront: boolean) {
  const { decision, criticalClosed } = useSyncExternalStore(
    subscribe,
    () => state,
  );

  useEffect(() => {
    void check();
    const subscription = AppState.addEventListener("change", (next) => {
      if (next === "active") void check();
    });
    const stopDownloads = onAppUpdateDownloaded(() => void check(true));
    return () => {
      subscription.remove();
      stopDownloads();
    };
  }, []);

  // Once per app run, and never over another screen.
  useEffect(() => {
    if (decision !== "critical" || !inFront || criticalStarted) return;
    criticalStarted = true;
    void updateCritical();
  }, [decision, inFront]);

  return {
    offer: decision === "dialog",
    downloaded: decision === "restart",
    security: decision === "critical" && criticalClosed,
    updateNow: () => void updateNow(),
    later,
    skip,
    updateCritical: () => void updateCritical(),
    restart,
  };
}
