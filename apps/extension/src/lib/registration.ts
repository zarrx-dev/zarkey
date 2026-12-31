// The content scripts run on pages only while their switch is on, so they are
// registered at runtime instead of being listed in the manifest.

import { showOn } from "./drop-settings.ts";
import { offerOn } from "./save-settings.ts";
import { SITE_MATCHES } from "./site-matches.ts";

export const SCRIPT_ID = "save";
export const BOXES_SCRIPT_ID = "boxes";

const SCRIPTS = [
  { id: SCRIPT_ID, on: offerOn },
  { id: BOXES_SCRIPT_ID, on: showOn },
];

let chain: Promise<unknown> = Promise.resolve();

async function sync(id: string, on: () => Promise<boolean>): Promise<void> {
  const script: chrome.scripting.RegisteredContentScript = {
    id,
    js: [`${id}.js`],
    matches: [...SITE_MATCHES],
    runAt: "document_idle",
    allFrames: false,
    persistAcrossSessions: true,
  };
  const registered = await chrome.scripting.getRegisteredContentScripts({
    ids: [id],
  });
  if (!(await on())) {
    if (registered.length) {
      await chrome.scripting.unregisterContentScripts({ ids: [id] });
    }
  } else if (registered.length) {
    await chrome.scripting.updateContentScripts([script]);
  } else {
    await chrome.scripting.registerContentScripts([script]);
  }
}

/** Makes the registrations match the switches. Safe to call at any time. */
export function syncRegistration(): Promise<void> {
  const run = chain.then(async () => {
    for (const { id, on } of SCRIPTS) {
      // One failing must not stop the other.
      await sync(id, on).catch(() => {});
    }
  });
  chain = run.catch(() => {});
  return chain as Promise<void>;
}
