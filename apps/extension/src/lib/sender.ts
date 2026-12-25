/**
 * True when a message or port comes from one of the extension's own pages.
 * A content script has the extension's id too, but the address of the web page
 * it runs in.
 */
export function isFromOwnPage(sender: chrome.runtime.MessageSender): boolean {
  if (sender.id !== chrome.runtime.id) {
    return false;
  }
  const base = chrome.runtime.getURL("");
  if (sender.url !== undefined) {
    return sender.url.startsWith(base);
  }
  return sender.origin !== undefined && `${sender.origin}/` === base;
}

/**
 * The tab and origin of a content script in the top frame of a web page, else
 * null. Both come from the browser, never from the message.
 */
export function pageSender(
  sender: chrome.runtime.MessageSender,
): { tabId: number; origin: string } | null {
  const tabId = sender.tab?.id;
  if (
    sender.id !== chrome.runtime.id ||
    tabId === undefined ||
    sender.frameId !== 0 ||
    sender.url === undefined
  ) {
    return null;
  }
  let url: URL;
  try {
    url = new URL(sender.url);
  } catch {
    return null;
  }
  // A sandboxed page has the origin "null" whatever its address.
  if (
    (url.protocol !== "https:" && url.protocol !== "http:") ||
    sender.origin === "null"
  ) {
    return null;
  }
  return { tabId, origin: url.origin };
}
