/**
 * The "Encrypt usernames" switch, kept on this phone only. The file is read every time, with no
 * cached state: the autofill activity is a separate React root and must see a change at once.
 */
import { File } from "expo-file-system";
import { appPaths } from "./paths";

function flag(): File {
  return new File(`file://${appPaths.encryptNames}`);
}

/** Off unless switched on. */
export function encryptNamesEnabled(): boolean {
  try {
    return flag().exists;
  } catch {
    return false;
  }
}

/** Never throws. */
export function setEncryptNames(on: boolean): void {
  try {
    const file = flag();
    if (on) file.create({ intermediates: true, overwrite: true });
    else if (file.exists) file.delete();
  } catch {
    // The switch shows what is stored.
  }
}
