// What the features on web pages have in common: a switch that needs site
// access, and a list of hosts it stays away from.

import { SITE_MATCHES } from "./site-matches.ts";

/** A browser can keep site access from an extension (Firefox lets people refuse it). */
export async function hasSiteAccess(): Promise<boolean> {
  try {
    return await chrome.permissions.contains({ origins: [...SITE_MATCHES] });
  } catch {
    return false;
  }
}

export function siteSwitch(key: string) {
  /** The switch as chosen; on until it is turned off. */
  const chosen = async (): Promise<boolean> => {
    const stored = await chrome.storage.local.get(key);
    return stored[key] !== false;
  };
  return {
    chosen,
    set: (on: boolean): Promise<void> =>
      chrome.storage.local.set({ [key]: on }),
    /** The switch as it shows: never on without site access. */
    on: async (): Promise<boolean> =>
      (await chosen()) && (await hasSiteAccess()),
  };
}

export function hostList(key: string) {
  const read = async (): Promise<string[]> => {
    const stored = await chrome.storage.local.get(key);
    return (stored[key] as string[] | undefined) ?? [];
  };
  return {
    read,
    add: async (host: string): Promise<void> => {
      const list = await read();
      if (!list.includes(host)) {
        await chrome.storage.local.set({ [key]: [...list, host] });
      }
    },
    remove: async (host: string): Promise<void> => {
      const next = (await read()).filter((h) => h !== host);
      if (next.length === 0) {
        await chrome.storage.local.remove(key);
      } else {
        await chrome.storage.local.set({ [key]: next });
      }
    },
  };
}
