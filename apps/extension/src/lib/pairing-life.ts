import { fetchPairingStatus, RelayHttpError } from "./relay.ts";
import { getPairing, getPairings, setPairingExpiry } from "./state.ts";

const END_PREFIX = "pairing-end:";
const REFRESH_PREFIX = "pairing-refresh:";
const CHECK_ALARM = "pairing-check";
const CHECK_PERIOD_MINUTES = 60;
/** The owner usually picks the end time on the phone just after pairing. */
const REFRESH_AFTER_PAIRING_MINUTES = [1, 5];

let forget: (id: string) => Promise<void> = async () => {};

/** The controller sets how a pairing is forgotten locally (no relay call). */
export function setForgetHook(hook: (id: string) => Promise<void>): void {
  forget = hook;
}

/** True when the relay no longer has this pairing: it ended (410) or was removed (401). */
export function isGone(error: unknown): boolean {
  return (
    error instanceof RelayHttpError &&
    (error.status === 410 || error.status === 401)
  );
}

export async function clearEndAlarm(id: string): Promise<void> {
  try {
    await chrome.alarms.clear(`${END_PREFIX}${id}`);
  } catch {
    // alarms are best effort
  }
}

async function scheduleEnd(id: string, expiresAt: number | null) {
  try {
    if (expiresAt === null) {
      await chrome.alarms.clear(`${END_PREFIX}${id}`);
    } else {
      await chrome.alarms.create(`${END_PREFIX}${id}`, { when: expiresAt });
    }
  } catch {
    // alarms are best effort
  }
}

/**
 * Asks the relay when a pairing ends, keeps it, and sets the alarm. A network error changes nothing.
 * Just after pairing the phone may not have registered yet, so there a 401 changes nothing; 410 still forgets.
 */
export async function refreshPairing(
  id: string,
  { justPaired = false }: { justPaired?: boolean } = {},
): Promise<void> {
  try {
    const pairing = await getPairing(id);
    if (!pairing) {
      return;
    }
    const { expiresAt } = await fetchPairingStatus(pairing);
    if (await setPairingExpiry(id, expiresAt)) {
      await scheduleEnd(id, expiresAt);
    }
  } catch (error) {
    const notRegisteredYet =
      justPaired && error instanceof RelayHttpError && error.status === 401;
    if (isGone(error) && !notRegisteredYet) {
      await forget(id);
    }
  }
}

/** Right after pairing: ask now, and again 1 and 5 minutes later. */
export async function pairingCompleted(id: string): Promise<void> {
  try {
    for (const minutes of REFRESH_AFTER_PAIRING_MINUTES) {
      await chrome.alarms.create(`${REFRESH_PREFIX}${id}:${minutes}`, {
        delayInMinutes: minutes,
      });
    }
  } catch {
    // alarms are best effort
  }
  await refreshPairing(id, { justPaired: true });
}

/** Forgets pairings already past their end time, schedules the rest from what is stored, then asks the relay. */
export async function checkPairings(): Promise<void> {
  const now = Date.now();
  for (const pairing of await getPairings()) {
    if (typeof pairing.expiresAt === "number") {
      if (pairing.expiresAt <= now) {
        await forget(pairing.id);
        continue;
      }
      await scheduleEnd(pairing.id, pairing.expiresAt);
    }
    await refreshPairing(pairing.id);
  }
}

/** Makes sure the hourly check exists, without restarting its timer on every wake-up. */
export async function ensureCheckAlarm(): Promise<void> {
  try {
    if (!(await chrome.alarms.get(CHECK_ALARM))) {
      await chrome.alarms.create(CHECK_ALARM, {
        periodInMinutes: CHECK_PERIOD_MINUTES,
      });
    }
  } catch {
    // alarms are best effort
  }
}

export async function handleAlarm(name: string): Promise<void> {
  if (name === CHECK_ALARM) {
    await checkPairings();
  } else if (name.startsWith(END_PREFIX)) {
    await forget(name.slice(END_PREFIX.length));
  } else if (name.startsWith(REFRESH_PREFIX)) {
    const rest = name.slice(REFRESH_PREFIX.length);
    await refreshPairing(rest.slice(0, rest.lastIndexOf(":")), {
      justPaired: true,
    });
  }
}
