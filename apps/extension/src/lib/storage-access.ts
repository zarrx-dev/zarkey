// Content scripts can read local storage by default, and it holds the pairing
// keys. This closes it to them. Session storage is closed to them already.

/** For every start of the background. A browser without the call keeps going. */
export async function lockStorage(): Promise<void> {
  const local = chrome.storage.local;
  if (typeof local.setAccessLevel !== "function") {
    return;
  }
  try {
    await local.setAccessLevel({ accessLevel: "TRUSTED_CONTEXTS" });
  } catch {
    // Not offered for this area: nothing else to do.
  }
}
