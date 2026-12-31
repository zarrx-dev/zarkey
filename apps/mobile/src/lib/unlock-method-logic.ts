import type { UnlockMethod } from "../../modules/zarkey-keystore";

/**
 * Texts and icon for the way a remembered passphrase is opened. "none" reads like a fingerprint,
 * for the places that stay visible then.
 */
export function unlockTexts(method: UnlockMethod) {
  const screenLock = method === "screen-lock";
  const name = screenLock ? "screen lock" : "fingerprint";
  return {
    remember: `Remember with ${name}`,
    unlock: `Unlock with ${name}`,
    icon: screenLock ? ("lock" as const) : ("finger" as const),
  };
}
