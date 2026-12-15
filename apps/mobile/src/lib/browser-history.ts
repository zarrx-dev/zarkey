import { File } from "expo-file-system";
import {
  addHistoryEntry,
  type HistoryEntry,
  isHistoryEntry,
} from "./browser-history-logic";
import { appPaths } from "./paths";

export type { EndReason, HistoryEntry } from "./browser-history-logic";

function file(): File {
  return new File(`file://${appPaths.browserHistory}`);
}

/** Ended pairings, newest first; empty when there are none or the file is unreadable. */
export function listBrowserHistory(): HistoryEntry[] {
  try {
    const f = file();
    if (!f.exists) return [];
    const parsed: unknown = JSON.parse(f.textSync());
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(isHistoryEntry).sort((a, b) => b.endedAt - a.endedAt);
  } catch {
    return [];
  }
}

/** Adds an ended pairing to the history, keeping the newest 50. Never throws. */
export function appendBrowserHistory(entry: HistoryEntry): void {
  try {
    // Read the current list before create(overwrite) empties the file.
    const next = addHistoryEntry(listBrowserHistory(), entry);
    const f = file();
    f.create({ intermediates: true, overwrite: true });
    f.writeSync(JSON.stringify(next));
  } catch {
    // The history simply stays as it was.
  }
}
