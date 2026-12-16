import {
  checkRelayUrl,
  RelayInfo,
  RelayUrlError,
  relayCompatibility,
} from "@zarkey/protocol";
import { DEFAULT_RELAY_URL } from "./config.ts";

const RELAY_KEY = "relayUrl";

/** How long the relay gets to answer when its address is checked. */
export const RELAY_CHECK_TIMEOUT_MS = 5_000;

export const RELAY_MESSAGES = {
  scheme: "Use an https address",
  invalid: "Enter a valid address",
  port: "Use a port from 1 to 65535",
  unreachable: "Can't reach this relay",
  notRelay: "Not a Zarkey relay",
  clientTooOld: "Update Zarkey",
  relayTooOld: "Relay needs an update",
} as const;

export type RelayCheck =
  | { ok: true; url: string }
  | {
      ok: false;
      message: (typeof RELAY_MESSAGES)[keyof typeof RELAY_MESSAGES];
    };

/** The relay new pairings use: the one chosen in the popup, else the build default. */
export async function getRelayUrl(): Promise<string> {
  const stored = await chrome.storage.local.get(RELAY_KEY);
  const url = stored[RELAY_KEY];
  return typeof url === "string" && url ? url : DEFAULT_RELAY_URL;
}

export async function setRelayUrl(url: string): Promise<void> {
  await chrome.storage.local.set({ [RELAY_KEY]: url });
}

/** Goes back to the default relay. */
export async function resetRelayUrl(): Promise<void> {
  await chrome.storage.local.remove(RELAY_KEY);
}

/** The host of a relay address, with its port when it has one. */
export function relayHost(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

/**
 * Checks that an address is allowed and answers as a Zarkey relay this build can talk to.
 * Never throws; the result carries the short message to show.
 */
export async function checkRelay(
  input: string,
  options: { fetchImpl?: typeof fetch; timeoutMs?: number } = {},
): Promise<RelayCheck> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const text = input.trim();
  let url: string;
  try {
    url = checkRelayUrl(text);
  } catch (error) {
    if (error instanceof RelayUrlError) {
      // An address without a scheme at all is a scheme problem to the user.
      const bare = error.problem === "invalid" && !text.includes("://");
      return {
        ok: false,
        message:
          bare || error.problem === "scheme"
            ? RELAY_MESSAGES.scheme
            : RELAY_MESSAGES[error.problem],
      };
    }
    return { ok: false, message: RELAY_MESSAGES.invalid };
  }

  const controller = new AbortController();
  const timer = setTimeout(
    () => controller.abort(),
    options.timeoutMs ?? RELAY_CHECK_TIMEOUT_MS,
  );
  let body: string;
  try {
    const response = await fetchImpl(`${url}/v1/info`, {
      signal: controller.signal,
      credentials: "omit",
    });
    if (!response.ok) {
      return { ok: false, message: RELAY_MESSAGES.unreachable };
    }
    body = await response.text();
  } catch {
    return { ok: false, message: RELAY_MESSAGES.unreachable };
  } finally {
    clearTimeout(timer);
  }

  let json: unknown;
  try {
    json = JSON.parse(body);
  } catch {
    return { ok: false, message: RELAY_MESSAGES.notRelay };
  }
  const info = RelayInfo.safeParse(json);
  if (!info.success) {
    return { ok: false, message: RELAY_MESSAGES.notRelay };
  }
  const fit = relayCompatibility(info.data);
  if (fit === "client-too-old") {
    return { ok: false, message: RELAY_MESSAGES.clientTooOld };
  }
  if (fit === "relay-too-old") {
    return { ok: false, message: RELAY_MESSAGES.relayTooOld };
  }
  return { ok: true, url };
}

/** Checks the address and, only if it passes, makes it the relay for new pairings. */
export async function saveRelay(
  input: string,
  options: { fetchImpl?: typeof fetch; timeoutMs?: number } = {},
): Promise<RelayCheck> {
  const result = await checkRelay(input, options);
  if (result.ok) {
    await setRelayUrl(result.url);
  }
  return result;
}
