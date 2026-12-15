function startOfDay(ms: number): number {
  const d = new Date(ms);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

/** The time of day in the device's 24 or 12-hour style. */
function clock(ms: number): string {
  return new Date(ms).toLocaleTimeString(undefined, {
    hour: "2-digit",
    minute: "2-digit",
  });
}

/**
 * "Today, 14:05", "Yesterday, 21:40", "3 Dec, 09:12" (this year) or "3 Dec 2025" (older years);
 * "Not used yet" when unset.
 */
export function lastUsedText(at: number | undefined, now = Date.now()): string {
  if (at === undefined) return "Not used yet";
  const days = Math.round((startOfDay(now) - startOfDay(at)) / 86_400_000);
  if (days <= 0) return `Today, ${clock(at)}`;
  if (days === 1) return `Yesterday, ${clock(at)}`;
  const date = new Date(at);
  const sameYear = date.getFullYear() === new Date(now).getFullYear();
  if (sameYear) {
    const day = date.toLocaleDateString("en-GB", {
      day: "numeric",
      month: "short",
    });
    return `${day}, ${clock(at)}`;
  }
  return date.toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

/** "Today, 18:40", "Tomorrow, 09:10" or "12 Dec, 09:10": when something ahead happens. */
export function endTimeText(at: number, now = Date.now()): string {
  const days = Math.round((startOfDay(at) - startOfDay(now)) / 86_400_000);
  if (days <= 0) return `Today, ${clock(at)}`;
  if (days === 1) return `Tomorrow, ${clock(at)}`;
  const day = new Date(at).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    ...(new Date(at).getFullYear() === new Date(now).getFullYear()
      ? {}
      : { year: "numeric" as const }),
  });
  return `${day}, ${clock(at)}`;
}

/** "14:05" for today, "yesterday, 10:15", "3 Dec, 09:30" or "3 Dec 2025": a past moment in a history line. */
export function historyTimeText(at: number, now = Date.now()): string {
  const text = lastUsedText(at, now);
  if (text.startsWith("Today, ")) return text.slice("Today, ".length);
  return `${text.charAt(0).toLowerCase()}${text.slice(1)}`;
}

/** The list-row line: "Last used today, 14:05", or "Not used yet". */
export function lastUsedLine(at: number | undefined, now = Date.now()): string {
  const text = lastUsedText(at, now);
  if (at === undefined) return text;
  return `Last used ${text.charAt(0).toLowerCase()}${text.slice(1)}`;
}
