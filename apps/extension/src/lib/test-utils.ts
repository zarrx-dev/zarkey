import {
  createPairingOffer,
  extensionCompletePairing,
  phoneAcceptPairing,
  phoneOpenOffer,
} from "@zarkey/protocol";
import type { StoredPairing } from "./state.ts";

/** An in-memory stand-in for a chrome.storage area. */
export function memoryArea(): {
  data: Record<string, unknown>;
  get(keys?: string | string[]): Promise<Record<string, unknown>>;
  set(items: Record<string, unknown>): Promise<void>;
  remove(keys: string | string[]): Promise<void>;
} {
  const data: Record<string, unknown> = {};
  return {
    data,
    get: async (keys) => {
      const wanted = keys === undefined ? Object.keys(data) : [keys].flat();
      return Object.fromEntries(
        wanted.filter((k) => k in data).map((k) => [k, data[k]]),
      );
    },
    set: async (items) => {
      Object.assign(data, items);
    },
    remove: async (keys) => {
      for (const k of [keys].flat()) {
        delete data[k];
      }
    },
  };
}

/** An in-memory stand-in for chrome.alarms. `when` is set for absolute alarms. */
export function fakeAlarms() {
  const alarms = new Map<string, { when?: number; delayInMinutes?: number }>();
  return {
    alarms,
    create: async (
      name: string,
      info: {
        when?: number;
        delayInMinutes?: number;
        periodInMinutes?: number;
      },
    ) => {
      alarms.set(name, info);
    },
    get: async (name: string) =>
      alarms.has(name) ? { name, ...alarms.get(name) } : undefined,
    clear: async (name: string) => alarms.delete(name),
  };
}

/** A real pairing, made by running both sides of the pairing protocol. */
export function makePairing(
  deviceName: string,
  pairedAt = Date.now(),
): StoredPairing {
  const relayUrl = "http://localhost:8787";
  const offer = createPairingOffer({ relayUrl, browserName: "Brave" });
  const opened = phoneOpenOffer(offer.qr, offer.hello);
  const accepted = phoneAcceptPairing(
    opened,
    deviceName,
    "ExponentPushToken[test]",
    null,
  );
  const record = extensionCompletePairing(offer.state, accepted.phoneMessage);
  return {
    id: record.rid,
    relayUrl,
    record,
    name: record.deviceName,
    pairedAt,
  };
}
