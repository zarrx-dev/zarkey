/** Why a pairing ended. */
export type EndReason = "time" | "removed-in-browser";

/** One ended pairing, as kept in the history. */
export type HistoryEntry = {
  rid: string;
  name: string;
  /** Milliseconds since the epoch. */
  pairedAt: number;
  endedAt: number;
  reason: EndReason;
  /** Site hosts the browser was sent something for, in order. */
  sites: string[];
};

/**
 * When a pairing really ended: for "time" with an end time, the end time itself (the phone may
 * only notice later), but never later than `now` (the relay can end it early); else `now`.
 */
export function endedAtFor(
  reason: EndReason,
  expiresAt: number | null | undefined,
  now: number,
): number {
  return reason === "time" && typeof expiresAt === "number"
    ? Math.min(now, expiresAt)
    : now;
}

export const HISTORY_MAX = 50;
export const SITES_MAX = 20;

/** Adds a host to a browser's used sites: unique, in order, at most SITES_MAX. */
export function addSite(sites: readonly string[], host: string): string[] {
  if (host === "" || sites.includes(host) || sites.length >= SITES_MAX) {
    return [...sites];
  }
  return [...sites, host];
}

/** The history with `entry` added: one entry per pairing, newest first, at most HISTORY_MAX. */
export function addHistoryEntry(
  list: readonly HistoryEntry[],
  entry: HistoryEntry,
): HistoryEntry[] {
  return [entry, ...list.filter((e) => e.rid !== entry.rid)]
    .sort((a, b) => b.endedAt - a.endedAt)
    .slice(0, HISTORY_MAX);
}

export function isHistoryEntry(value: unknown): value is HistoryEntry {
  if (typeof value !== "object" || value === null) return false;
  const item = value as Record<string, unknown>;
  return (
    typeof item.rid === "string" &&
    typeof item.name === "string" &&
    typeof item.pairedAt === "number" &&
    typeof item.endedAt === "number" &&
    (item.reason === "time" || item.reason === "removed-in-browser") &&
    Array.isArray(item.sites) &&
    item.sites.every((s) => typeof s === "string")
  );
}
