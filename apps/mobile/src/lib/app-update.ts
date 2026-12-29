/** What the user chose about updates, kept on this phone only. */
import { File } from "expo-file-system";
import { parseChoices, type UpdateChoices } from "./app-update-logic";
import { appPaths } from "./paths";

function file(): File {
  return new File(`file://${appPaths.appUpdate}`);
}

export function readUpdateChoices(): UpdateChoices {
  try {
    const stored = file();
    return parseChoices(stored.exists ? stored.textSync() : "{}");
  } catch {
    return parseChoices("{}");
  }
}

function save(patch: Partial<UpdateChoices>): void {
  try {
    const choices = { ...readUpdateChoices(), ...patch };
    const stored = file();
    stored.create({ intermediates: true, overwrite: true });
    stored.writeSync(JSON.stringify(choices));
  } catch {
    // The dialog is simply offered again.
  }
}

/** "Remind me later". Never throws. */
export function remindUpdateLater(now: number = Date.now()): void {
  save({ snoozedAt: now });
}

/** "Skip this version". Never throws. */
export function skipUpdateVersion(versionCode: number): void {
  save({ skippedVersionCode: versionCode });
}
