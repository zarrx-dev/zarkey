/** How long a browser stays paired: the choices the owner gets. */
export type PairingTime = {
  /** Short label for a button. */
  label: string;
  /** Length in milliseconds; null means the pairing never ends. */
  ms: number | null;
};

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

export const PAIRING_TIMES: readonly PairingTime[] = [
  { label: "30 min", ms: 30 * MINUTE },
  { label: "1 hour", ms: HOUR },
  { label: "1 day", ms: DAY },
  { label: "1 week", ms: 7 * DAY },
  { label: "Never", ms: null },
];

/** Dev variant only: a one-minute choice first, so an end can be tested on a phone. */
const TEST_PAIRING_TIME: PairingTime = { label: "1 min", ms: MINUTE };

/** The choices to show; the dev variant gets the extra "1 min" in front. */
export function pairingTimes(dev: boolean): readonly PairingTime[] {
  return dev ? [TEST_PAIRING_TIME, ...PAIRING_TIMES] : PAIRING_TIMES;
}

export const DEFAULT_PAIRING_TIME: PairingTime = PAIRING_TIMES[3];

/** The moment (milliseconds since the epoch) a pairing made `now` ends with this choice; null for never. */
export function endTimeFor(choice: PairingTime, now: number): number | null {
  return choice.ms === null ? null : now + choice.ms;
}

/** "42 min", "3 h", "2 days": the time left, short; never negative. */
export function timeLeftLabel(expiresAt: number, now: number): string {
  const left = Math.max(0, expiresAt - now);
  // Round up so the last minute reads "1 min"; capped so it never says "60 min".
  if (left < HOUR) return `${Math.min(59, Math.ceil(left / MINUTE))} min`;
  if (left < DAY) return `${Math.floor(left / HOUR)} h`;
  const days = Math.floor(left / DAY);
  return days === 1 ? "1 day" : `${days} days`;
}

/** Whether the browser's end time has passed. A record without an end time never ends. */
export function isEnded(
  browser: { expiresAt?: number | null },
  now: number,
): boolean {
  return typeof browser.expiresAt === "number" && browser.expiresAt <= now;
}
