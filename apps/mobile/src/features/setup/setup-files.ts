import { Directory, File } from "expo-file-system";
import type { Remote } from "../../lib/git-sync";
import { appPaths, INCOMING_STORE_PREFIX } from "../../lib/paths";

function fileOf(path: string): File {
  return new File(`file://${path}`);
}

/** Writes a private app file, creating folders and replacing what was there. */
export function writeTextFile(path: string, text: string): void {
  const file = fileOf(path);
  file.create({ intermediates: true, overwrite: true });
  file.writeSync(text);
}

/** Deletes a file or folder if it is there. */
export function removeIfPresent(path: string): void {
  try {
    const directory = new Directory(`file://${path}`);
    if (directory.exists) {
      directory.delete();
      return;
    }
  } catch {
    // Not a folder; try it as a file.
  }
  try {
    const file = fileOf(path);
    if (file.exists) file.delete();
  } catch {
    // Nothing more can be done if the system refuses.
  }
}

/** A private app file's text, or null when there is none. Throws when it cannot be read. */
export function readTextIfPresent(path: string): string | null {
  const file = fileOf(path);
  return file.exists ? file.textSync() : null;
}

/** Deletes clone folders left behind by an attempt that did not finish. */
export function removeIncomingStores(): void {
  try {
    for (const item of new Directory(`file://${appPaths.filesDir}`).list()) {
      if (
        item instanceof Directory &&
        item.name.startsWith(INCOMING_STORE_PREFIX)
      ) {
        item.delete();
      }
    }
  } catch {
    // A leftover only takes space; the next clone tries again.
  }
}

/** Reads the raw bytes of a file the user picked, or any readable URI. */
export async function readUriBytes(uri: string): Promise<ArrayBuffer> {
  const bytes = await new File(uri).bytes();
  return bytes.buffer.slice(
    bytes.byteOffset,
    bytes.byteOffset + bytes.byteLength,
  );
}

/** Saves the remote description that the sync code reads. */
export function writeRemote(remote: Remote): void {
  const record: Record<string, string> = {
    url: remote.url ?? "",
    auth: remote.auth,
  };
  if (remote.username) record.username = remote.username;
  if (remote.branch) record.branch = remote.branch;
  writeTextFile(appPaths.remote, JSON.stringify(record));
}
