/** Recently opened entries, kept on this phone only, and the switch for them. */
import { File } from "expo-file-system";
import { appPaths } from "./paths";
import {
  addRecent,
  renameRecent as renamed,
  dropRecent as without,
} from "./recent-logic";

function fileOf(path: string): File {
  return new File(`file://${path}`);
}

/** On unless switched off. */
export function recentEnabled(): boolean {
  try {
    return !fileOf(appPaths.recentOff).exists;
  } catch {
    return true;
  }
}

/** Off deletes the stored list at once. Never throws. */
export function setRecentEnabled(on: boolean): void {
  try {
    const flag = fileOf(appPaths.recentOff);
    if (on) {
      if (flag.exists) flag.delete();
      return;
    }
    flag.create({ intermediates: true, overwrite: true });
    const list = fileOf(appPaths.recent);
    if (list.exists) list.delete();
  } catch {
    // The switch shows what is stored.
  }
}

/** The stored paths, [] when there are none or the switch is off. */
export function readRecent(): string[] {
  try {
    const file = fileOf(appPaths.recent);
    if (!recentEnabled() || !file.exists) return [];
    const parsed: unknown = JSON.parse(file.textSync());
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is string => typeof item === "string");
  } catch {
    return [];
  }
}

function change(next: (list: string[]) => string[]): void {
  if (!recentEnabled()) return;
  try {
    const list = readRecent();
    const changed = next(list);
    if (JSON.stringify(changed) === JSON.stringify(list)) return;
    const file = fileOf(appPaths.recent);
    file.create({ intermediates: true, overwrite: true });
    file.writeSync(JSON.stringify(changed));
  } catch {
    // The list simply stays as it was.
  }
}

export function noteRecent(path: string): void {
  change((list) => addRecent(list, path));
}

export function renameRecent(moves: { from: string; to: string }[]): void {
  change((list) => renamed(list, moves));
}

export function dropRecent(path: string): void {
  change((list) => without(list, path));
}
