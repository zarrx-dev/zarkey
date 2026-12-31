import { useMemo } from "react";
import {
  getUnlockMethod,
  type UnlockMethod,
} from "../../modules/zarkey-keystore";
import { useSession } from "./session";

/**
 * Read when the screen shows and again when the app comes back, as a fingerprint or screen lock
 * can be set up in between.
 */
export function useUnlockMethod(): UnlockMethod {
  const { foreground } = useSession();
  // biome-ignore lint/correctness/useExhaustiveDependencies: coming back is the trigger
  return useMemo(() => getUnlockMethod(), [foreground]);
}
