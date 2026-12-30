type StackRoute = { name: string; params?: object };

function decoded(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/**
 * How many screens to go back to reach the folder screen of `path`, or null when
 * the stack has none. The param is decoded the way the screen itself reads it.
 */
export function folderStepsBack(
  routes: readonly StackRoute[],
  index: number,
  path: string,
): number | null {
  for (let i = index; i >= 0; i--) {
    const route = routes[i];
    if (route?.name !== "vault/folder") continue;
    const value = (route.params as { path?: unknown } | undefined)?.path;
    if (typeof value === "string" && decoded(value) === path) return index - i;
  }
  return null;
}

/** The folder itself when it is known, else the nearest known one above it, "" at the top. */
export function nearestFolder(
  path: string,
  known: ReadonlyMap<string, unknown>,
): string {
  let folder = path;
  while (folder && !known.has(folder)) {
    folder = folder.slice(0, Math.max(folder.lastIndexOf("/"), 0));
  }
  return folder;
}
