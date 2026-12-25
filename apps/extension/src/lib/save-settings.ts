// The "Offer to save logins" switch and the "Never save on" list.

import { SITE_MATCHES } from "./site-matches.ts";

export const OFFER_KEY = "offerSave";
export const NEVER_KEY = "neverSave";

/** The switch as chosen; on until it is turned off. */
export async function offerChosen(): Promise<boolean> {
  const stored = await chrome.storage.local.get(OFFER_KEY);
  return stored[OFFER_KEY] !== false;
}

export async function setOfferChosen(on: boolean): Promise<void> {
  await chrome.storage.local.set({ [OFFER_KEY]: on });
}

/** A browser can keep site access from an extension (Firefox lets people refuse it). */
export async function hasSiteAccess(): Promise<boolean> {
  try {
    return await chrome.permissions.contains({ origins: [...SITE_MATCHES] });
  } catch {
    return false;
  }
}

/** The switch as it shows: never on without site access. */
export async function offerOn(): Promise<boolean> {
  return (await offerChosen()) && (await hasSiteAccess());
}

export async function neverList(): Promise<string[]> {
  const stored = await chrome.storage.local.get(NEVER_KEY);
  return (stored[NEVER_KEY] as string[] | undefined) ?? [];
}

export async function addNever(host: string): Promise<void> {
  const list = await neverList();
  if (!list.includes(host)) {
    await chrome.storage.local.set({ [NEVER_KEY]: [...list, host] });
  }
}

export async function removeNever(host: string): Promise<void> {
  const next = (await neverList()).filter((h) => h !== host);
  if (next.length === 0) {
    await chrome.storage.local.remove(NEVER_KEY);
  } else {
    await chrome.storage.local.set({ [NEVER_KEY]: next });
  }
}
