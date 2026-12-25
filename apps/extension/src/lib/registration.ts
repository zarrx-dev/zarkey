// The content script runs on pages only while the switch is on, so it is
// registered at runtime instead of being listed in the manifest.

import { offerOn } from "./save-settings.ts";
import { SITE_MATCHES } from "./site-matches.ts";

export const SCRIPT_ID = "save";

let chain: Promise<unknown> = Promise.resolve();

/** Makes the registration match the switch. Safe to call at any time. */
export function syncRegistration(): Promise<void> {
  const run = chain.then(async () => {
    const script: chrome.scripting.RegisteredContentScript = {
      id: SCRIPT_ID,
      js: ["save.js"],
      matches: [...SITE_MATCHES],
      runAt: "document_idle",
      allFrames: false,
      persistAcrossSessions: true,
    };
    const registered = await chrome.scripting.getRegisteredContentScripts({
      ids: [SCRIPT_ID],
    });
    if (!(await offerOn())) {
      if (registered.length) {
        await chrome.scripting.unregisterContentScripts({ ids: [SCRIPT_ID] });
      }
    } else if (registered.length) {
      await chrome.scripting.updateContentScripts([script]);
    } else {
      await chrome.scripting.registerContentScripts([script]);
    }
  });
  chain = run.catch(() => {});
  return chain as Promise<void>;
}
