import {
  describeRecipients,
  entriesMissingKey,
  reencryptEntries,
} from "@zarkey/native";
import { readPhoneKey } from "../features/settings/keys-data";
import { pushRemote, type Remote } from "./git-sync";
import { appPaths } from "./paths";
import type { Session } from "./session";
import { trustedFingerprints } from "./trusted-keys";
import { normalizeFingerprint } from "./trusted-keys-logic";

/**
 * After a sync: when the app is already unlocked, encrypts the entries that a trusted
 * recipient (another device, never this phone) cannot open yet, and pushes them. It never asks
 * for the passphrase and never shows anything; anything that fails is left for the next sync.
 */
export async function catchUpTrustedKeys(
  session: Pick<Session, "unlocked" | "getPassphrase" | "readSecretKey">,
  remote: Remote,
): Promise<void> {
  const passphrase = session.unlocked ? session.getPassphrase() : null;
  if (passphrase === null) return;
  try {
    const own = readPhoneKey()?.fingerprint;
    const ownClean = own ? normalizeFingerprint(own) : null;
    const trusted = trustedFingerprints();
    const inStore = new Set(
      describeRecipients(appPaths.store, undefined).flatMap((info) =>
        info.fingerprint ? [normalizeFingerprint(info.fingerprint)] : [],
      ),
    );
    const missing = new Set<string>();
    for (const fingerprint of trusted) {
      if (fingerprint === ownClean || !inStore.has(fingerprint)) continue;
      try {
        for (const entry of entriesMissingKey(
          appPaths.store,
          fingerprint,
          undefined,
        ).missing) {
          missing.add(entry);
        }
      } catch {
        // This key cannot be checked now; the others still are.
      }
    }
    if (missing.size === 0) return;
    await reencryptEntries(
      appPaths.store,
      await session.readSecretKey(),
      passphrase,
      trusted,
      [...missing],
      { onProgress: () => undefined },
    );
    await pushRemote(remote, "Add trusted keys to entries");
  } catch {
    // Left for the next sync.
  }
}
