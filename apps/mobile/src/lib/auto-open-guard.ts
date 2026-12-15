import { useEffect } from "react";

let blockers = 0;

/** Whether a screen or sheet is open where a sign-in request must not take over the screen. */
export function autoOpenBlocked(): boolean {
  return blockers > 0;
}

/** While `active`, a sign-in request that arrives shows a banner instead of opening itself. */
export function useBlockAutoOpen(active = true): void {
  useEffect(() => {
    if (!active) return;
    blockers += 1;
    return () => {
      blockers -= 1;
    };
  }, [active]);
}

/** Routes where the owner may be typing or have unsaved changes. */
const BLOCKED_PREFIXES = [
  "/setup",
  "/entry/edit",
  "/browsers/pair",
  "/browsers/request",
];
const SAFE_SETTINGS = ["/settings/about", "/settings/licences"];

/** Whether the route is one where a request must not open by itself. */
export function routeBlocksAutoOpen(pathname: string): boolean {
  if (BLOCKED_PREFIXES.some((p) => pathname.startsWith(p))) return true;
  if (pathname.startsWith("/settings/")) {
    return !SAFE_SETTINGS.includes(pathname);
  }
  return false;
}
