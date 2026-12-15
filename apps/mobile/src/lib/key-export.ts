import { wrapKeyFile } from "@zarkey/native";
import { Directory, File, Paths } from "expo-file-system";
import * as Sharing from "expo-sharing";

/** Help page that explains how to import the key file elsewhere. Hidden while empty. */
export const KEY_IMPORT_HELP_URL = "";

const FILE_PREFIX = "zarkey-key-";
const FILE_SUFFIX = ".sec.pgp";
const FILE_MIME = "application/octet-stream";

/** "zarkey-key-" and the first eight characters of the fingerprint. */
export function exportFileName(fingerprint: string): string {
  const id = fingerprint.replace(/[^0-9A-Fa-f]/g, "").slice(0, 8);
  return `${FILE_PREFIX}${id.toUpperCase()}${FILE_SUFFIX}`;
}

/** The key file text: the stored secret key wrapped with the backup code. */
export function buildKeyFile(
  secretKey: string,
  backupCode: string,
): Promise<string> {
  return wrapKeyFile(secretKey, backupCode);
}

function isCancel(error: unknown): boolean {
  const item = error as { code?: unknown; message?: unknown } | null;
  return (
    String(item?.code ?? "").includes("CANCEL") ||
    /cancel/i.test(String(item?.message ?? ""))
  );
}

/**
 * Asks for a folder (Android's own picker: Downloads, a USB stick, a cloud folder) and writes
 * the file there. Returns false when the picker was cancelled.
 */
export async function saveKeyFile(
  name: string,
  content: string,
): Promise<boolean> {
  let folder: Directory;
  try {
    folder = await Directory.pickDirectoryAsync();
  } catch (error) {
    if (isCancel(error)) return false;
    throw error;
  }
  const file = folder.createFile(name, FILE_MIME);
  file.write(content);
  return true;
}

/** Removes key files left in the cache by earlier shares. */
export function removeSharedKeyFiles(): void {
  try {
    for (const item of new Directory(Paths.cache).list()) {
      if (item instanceof File && item.name.startsWith(FILE_PREFIX)) {
        try {
          item.delete();
        } catch {
          // Left for the next sweep.
        }
      }
    }
  } catch {
    // The cache could not be listed; nothing to remove.
  }
}

/**
 * Writes the file to the cache and opens the share sheet. The file stays until
 * `removeSharedKeyFiles` is called, because the app that receives it may read it later.
 */
export async function shareKeyFile(
  name: string,
  content: string,
): Promise<void> {
  const file = new File(Paths.cache, name);
  file.create({ intermediates: true, overwrite: true });
  file.write(content);
  await Sharing.shareAsync(file.uri, {
    mimeType: FILE_MIME,
    dialogTitle: "Share backup",
  });
}
