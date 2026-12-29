/** What the user chose on the autofill cards, kept on this phone only. */
import { File } from "expo-file-system";
import { type CardChoices, parseCardChoices } from "./autofill-card-logic";
import { appPaths } from "./paths";

function file(): File {
  return new File(`file://${appPaths.autofillCard}`);
}

export function readCardChoices(): CardChoices {
  try {
    const stored = file();
    return parseCardChoices(stored.exists ? stored.textSync() : "{}");
  } catch {
    return parseCardChoices("{}");
  }
}

function save(patch: Partial<CardChoices>): void {
  try {
    const choices = { ...readCardChoices(), ...patch };
    const stored = file();
    stored.create({ intermediates: true, overwrite: true });
    stored.writeSync(JSON.stringify(choices));
  } catch {
    // The card is simply offered again.
  }
}

/** "Not now" on the autofill card. Never throws. */
export function snoozeAutofillCard(now: number = Date.now()): void {
  save({ autofillSnoozedAt: now });
}

/** "Never" on the autofill card, which stops the browser card too. Never throws. */
export function stopAutofillCards(): void {
  save({ autofillNever: true });
}

/** "Not now" on the browser card. Never throws. */
export function snoozeBrowserCard(now: number = Date.now()): void {
  save({ browserSnoozedAt: now });
}

/** "Never" on the browser card, for the browsers it named. Never throws. */
export function stopBrowserCard(packageNames: string[]): void {
  const known = readCardChoices().browserNever;
  save({ browserNever: [...new Set([...known, ...packageNames])] });
}
