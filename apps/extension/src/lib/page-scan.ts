// Runs a scan in a tab. The only way the extension reads or fills a page from
// outside it.

import type { Scans } from "./page/fill.ts";

/** Built from entrypoints/page.ts. */
export const SCAN_FILE = "/page.js";
/** Where page.js puts the scans, in the extension's own world of the page. */
export const SCANS_KEY = "zarkeyScans";

/**
 * Copied into the page alone, so it uses nothing from outside its own body. It
 * finds no scans when the page was replaced after page.js went in.
 */
function callScan(key: string, name: string, args: unknown[]): unknown {
  const page = globalThis as unknown as Record<
    string,
    Record<string, (...all: unknown[]) => unknown> | undefined
  >;
  return page[key]?.[name](...args);
}

/**
 * The scan's result from the tab's top frame, or undefined when there is none.
 * The file goes in every time, so that the newest version is the one called.
 */
export async function scanPage<Name extends keyof Scans>(
  tabId: number,
  name: Name,
  ...args: Parameters<Scans[Name]>
): Promise<ReturnType<Scans[Name]> | undefined> {
  await chrome.scripting.executeScript({
    target: { tabId },
    files: [SCAN_FILE],
  });
  const [result] = await chrome.scripting.executeScript({
    target: { tabId },
    func: callScan,
    args: [SCANS_KEY, name, args],
  });
  return (result?.result ?? undefined) as ReturnType<Scans[Name]> | undefined;
}
