import { useEffect, useState, useSyncExternalStore } from "react";
import { getAppLabel } from "../../modules/zarkey-keystore";
import { entryPackage } from "./entry-icon";
import { describeEntry } from "./entry-path";
import { useSettings } from "./settings";

/** Installed-app names by package: the name, or null when not installed. Lives for the session. */
const labels = new Map<string, string | null>();
const lookups = new Map<string, Promise<string | null>>();
const listeners = new Set<() => void>();
let version = 0;

function lookupLabel(packageName: string): Promise<string | null> {
  const known = labels.get(packageName);
  if (known !== undefined) return Promise.resolve(known);
  let pending = lookups.get(packageName);
  if (!pending) {
    pending = getAppLabel(packageName).then((label) => {
      labels.set(packageName, label);
      lookups.delete(packageName);
      // Only a found name changes what is shown or searched.
      if (label) {
        version += 1;
        for (const listener of listeners) listener();
      }
      return label;
    });
    lookups.set(packageName, pending);
  }
  return pending;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Changes whenever a new app name is learned; use it to refresh a search. */
export function useAppLabelsVersion(): number {
  return useSyncExternalStore(subscribe, () => version);
}

/** The app name already resolved for an entry path, or null. Never calls native code. */
export function knownAppLabel(path: string): string | null {
  const packageName = entryPackage({ path });
  return packageName ? (labels.get(packageName) ?? null) : null;
}

export type AppTitle = { title: string; sub: string };

/** Title and secondary line for an app name: the package goes to the secondary line. */
function withLabel(path: string, packageName: string, label: string): AppTitle {
  const display = describeEntry(path);
  const ref = display.group ? `${display.group}/${packageName}` : packageName;
  return { title: label, sub: display.name ? `${display.name}, ${ref}` : ref };
}

/**
 * Overrides for an entry whose site segment is an installed app's package name: the app's name as
 * title and the package in the secondary line. Null for every other entry, while the name is being
 * looked up, and when the "App icons" setting is off.
 */
export function useAppTitle(path: string): AppTitle | null {
  const { settings } = useSettings();
  const packageName = settings.appIcons ? entryPackage({ path }) : null;
  const [label, setLabel] = useState<string | null | undefined>(() =>
    packageName ? labels.get(packageName) : null,
  );

  useEffect(() => {
    if (!packageName) {
      setLabel(null);
      return;
    }
    let live = true;
    setLabel(labels.get(packageName));
    void lookupLabel(packageName).then((found) => {
      if (live) setLabel(found);
    });
    return () => {
      live = false;
    };
  }, [packageName]);

  return packageName && label ? withLabel(path, packageName, label) : null;
}
