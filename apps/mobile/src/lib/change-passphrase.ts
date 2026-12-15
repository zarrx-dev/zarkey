import { importSecretKey, reprotectKey } from "@zarkey/native";
import { writeTextFile } from "../features/setup/setup-files";
import { isWrongPassphrase } from "../features/setup/setup-logic";
import { readTextFile, textToBytes } from "./files";
import { readOtherSecretKeyEntries, writeOtherSecretKey } from "./other-keys";
import { appPaths } from "./paths";

export type ChangeResult = "ok" | "wrong" | "same" | "error";

/**
 * Protects this phone's key and every other key with `next` in place of `current`. Nothing is
 * saved unless every key was re-protected; if saving fails part way, the files already written
 * are put back as they were.
 */
export async function changeKeysPassphrase(
  current: string,
  next: string,
): Promise<ChangeResult> {
  try {
    const phoneSecret = await readTextFile(appPaths.phoneSecretKey);
    if (current === next) {
      try {
        await importSecretKey(phoneSecret, current);
        return "same";
      } catch (error) {
        return isWrongPassphrase(error) ? "wrong" : "error";
      }
    }

    let phoneNext: string;
    try {
      phoneNext = (await reprotectKey(textToBytes(phoneSecret), current, next))
        .secretKey;
    } catch (error) {
      return isWrongPassphrase(error) ? "wrong" : "error";
    }

    const others = await readOtherSecretKeyEntries();
    const othersNext: { fingerprint: string; before: string; after: string }[] =
      [];
    for (const entry of others) {
      const key = await reprotectKey(
        textToBytes(entry.secretKey),
        current,
        next,
      );
      othersNext.push({
        fingerprint: entry.fingerprint,
        before: entry.secretKey,
        after: key.secretKey,
      });
    }

    const written: (() => void)[] = [];
    try {
      for (const item of othersNext) {
        writeOtherSecretKey(item.fingerprint, item.after);
        written.push(() => writeOtherSecretKey(item.fingerprint, item.before));
      }
      writeTextFile(appPaths.phoneSecretKey, phoneNext);
    } catch {
      for (const undo of written.reverse()) {
        try {
          undo();
        } catch {
          // The key stays readable with the new passphrase; nothing more to do.
        }
      }
      return "error";
    }
    return "ok";
  } catch {
    return "error";
  }
}
