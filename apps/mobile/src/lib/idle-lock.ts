/** Used when the "Stays unlocked" value cannot be read. */
export const DEFAULT_LOCK_MS = 5 * 60 * 1000;
/** Idle limit when "Stays unlocked" is "Not at all" (lock when leaving the app). */
export const IDLE_FLOOR_MS = 60 * 1000;

/** Milliseconds from a value such as "5m", "30s" or "1h"; null when not understood. */
export function parseLockAfter(value: string): number | null {
  if (/^0+$/.test(value.trim())) return 0;
  const match = /^(\d+)\s*(s|m|h)$/i.exec(value.trim());
  if (!match) return null;
  const amount = Number(match[1]);
  const unit = (match[2] ?? "m").toLowerCase();
  const factor = unit === "s" ? 1000 : unit === "m" ? 60_000 : 3_600_000;
  return amount * factor;
}

/** How long the app may sit untouched in the foreground before it locks. */
export function idleLimitMs(lockAfter: string): number {
  const limit = parseLockAfter(lockAfter) ?? DEFAULT_LOCK_MS;
  return limit === 0 ? IDLE_FLOOR_MS : limit;
}

/** Milliseconds left until the idle lock; zero or less means lock now. */
export function idleRemainingMs(
  lastActivityAt: number,
  now: number,
  limitMs: number,
): number {
  return lastActivityAt + limitMs - now;
}
