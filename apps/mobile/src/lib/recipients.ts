/**
 * Which keys may open an entry, as far as renames need to know: a folder can hold its own
 * .gpg-id, and the nearest one at or above an entry applies. A rename moves only entry
 * files, so it must not put an entry under other recipients.
 */

/**
 * The text of a folder's .gpg-id ("" is the top of the store), or null when there is
 * none. Throws when there is one that cannot be read.
 */
export type ReadGpgId = (folder: string) => string | null;

/** Whether the entry at `to` would have the same recipients as at `from`. */
export type SameRecipients = (from: string, to: string) => boolean;

type Governing = {
  /** The folder of the .gpg-id that applies. */
  folder: string;
  /** Its recipient lines; empty when it lists none or cannot be read. */
  lines: Set<string>;
};

/** The recipient lines of a .gpg-id, as the store reads them. */
function parseGpgId(text: string): string[] {
  return text
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith("#"));
}

function parentOf(path: string): string {
  return path.slice(0, Math.max(path.lastIndexOf("/"), 0));
}

/**
 * A check that reads each folder once. Make a new one for every operation, as a sync
 * can change the files. Paths are case sensitive. When a .gpg-id lists nothing or
 * cannot be read, only two paths under that very file count as the same.
 */
export function recipientCheck(read: ReadGpgId): SameRecipients {
  const cache = new Map<string, Set<string> | null>();
  const linesOf = (folder: string): Set<string> | null => {
    let lines = cache.get(folder);
    if (lines === undefined) {
      try {
        const text = read(folder);
        lines = text === null ? null : new Set(parseGpgId(text));
      } catch {
        lines = new Set();
      }
      cache.set(folder, lines);
    }
    return lines;
  };
  const governing = (path: string): Governing | null => {
    let folder = parentOf(path);
    for (;;) {
      const lines = linesOf(folder);
      if (lines) return { folder, lines };
      if (!folder) return null;
      folder = parentOf(folder);
    }
  };
  return (from, to) => {
    const a = governing(from);
    const b = governing(to);
    // No .gpg-id on either side: the rename changes nothing.
    if (!a || !b) return a === b;
    if (a.folder === b.folder) return true;
    if (a.lines.size === 0 || a.lines.size !== b.lines.size) return false;
    return [...a.lines].every((line) => b.lines.has(line));
  };
}
