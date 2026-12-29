import { File } from "expo-file-system";
import { appPaths } from "./paths";

function file(): File {
  return new File(`file://${appPaths.localFolders}`);
}

/** The empty folders kept on this phone, [] when there are none. */
export function readLocalFolders(): string[] {
  try {
    const f = file();
    if (!f.exists) return [];
    const parsed: unknown = JSON.parse(f.textSync());
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is string => typeof item === "string");
  } catch {
    return [];
  }
}

/** Replaces the list. Never throws. */
export function writeLocalFolders(folders: string[]): void {
  try {
    const f = file();
    f.create({ intermediates: true, overwrite: true });
    f.writeSync(JSON.stringify(folders));
  } catch {
    // The list simply stays as it was.
  }
}
