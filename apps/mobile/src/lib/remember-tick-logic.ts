import type { UnlockMethod } from "../../modules/zarkey-keystore";

/** Whether the passphrase step shows the "Remember with ..." tick box. */
export function showsRememberTick(state: {
  /** "none" when the phone cannot keep it behind anything. */
  method: UnlockMethod;
  /** False where the passphrase is remembered anyway once unlocked. */
  allowed: boolean;
  /** Null until checked. */
  remembered: boolean | null;
  /** The period ended: it is remembered again without asking. */
  passphraseRequired: boolean;
}): boolean {
  return (
    state.method !== "none" &&
    state.allowed &&
    state.remembered === false &&
    !state.passphraseRequired
  );
}
