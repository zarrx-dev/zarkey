/** The secret key file is the truth: a save cut short can leave the public one behind. */
import { publicKeyFingerprint, publicKeyOfSecret } from "@zarkey/native";
import { File } from "expo-file-system";
import { writeTextFile } from "../features/setup/setup-files";
import { appPaths } from "./paths";

/** The fingerprint in the public key file, or null when it is missing or unreadable. */
function savedFingerprint(): string | null {
  try {
    const file = new File(`file://${appPaths.phonePublicKey}`);
    return file.exists ? publicKeyFingerprint(file.textSync()) : null;
  } catch {
    return null;
  }
}

/**
 * Rewrites the public key file when it does not belong to the secret key. False when there is
 * no secret key that can be read, or the public one could not be written. Never throws.
 */
export function repairPhonePublicKey(): boolean {
  try {
    const secret = new File(`file://${appPaths.phoneSecretKey}`);
    if (!secret.exists) return false;
    const key = publicKeyOfSecret(secret.textSync());
    if (savedFingerprint()?.toUpperCase() !== key.fingerprint.toUpperCase()) {
      writeTextFile(appPaths.phonePublicKey, key.publicKey);
    }
    return true;
  } catch {
    return false;
  }
}
