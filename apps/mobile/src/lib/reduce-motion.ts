import { useSyncExternalStore } from "react";
import { AccessibilityInfo } from "react-native";

// Asked once for the whole app, so a long list does not ask once per row.
let reduce = false;
const listeners = new Set<() => void>();

function set(on: boolean) {
  if (on === reduce) return;
  reduce = on;
  for (const listener of listeners) listener();
}

void AccessibilityInfo.isReduceMotionEnabled().then(set);
AccessibilityInfo.addEventListener("reduceMotionChanged", set);

/** The current answer, for code that reads it once. */
export function reduceMotionOn(): boolean {
  return reduce;
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** True while the system asks for less motion. */
export function useReduceMotion(): boolean {
  return useSyncExternalStore(subscribe, reduceMotionOn);
}
