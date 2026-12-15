import type { ClientInfo } from "@zarkey/protocol";
import { File } from "expo-file-system";
import { unwrapSecret, wrapSecret } from "../../modules/zarkey-keystore";
import { appendBrowserHistory } from "./browser-history";
import { addSite, type EndReason, endedAtFor } from "./browser-history-logic";
import { isEnded } from "./pairing-time";
import { appPaths } from "./paths";
import { RelayRequestError, setPairingExpiry } from "./relay-client";

/** A browser paired with this phone. Holds nothing that opens a request without the Keystore. */
export type PairedBrowser = {
  /** Routing id on the relay. */
  rid: string;
  browserName: string;
  relayUrl: string;
  /** Milliseconds since the epoch. */
  pairedAt: number;
  /** When the phone last sent an answer to this browser; unset on older records and until first use. */
  lastUsedAt?: number;
  /** Answers sent to this browser; unset on older records and until first use (reads as 0). */
  sentCount?: number;
  /** The name the pairing hello sent, set once at pairing and never renamed; unset on older records. */
  originalName?: string;
  /** What the browser last said about itself (hello, then every request). Rename never touches these. */
  clientBrowser?: string;
  clientBrowserVersion?: string;
  clientExtensionVersion?: string;
  /** The browser's public key (base64url). */
  ePk: string;
  /** Hash of the relay token, as the relay stores it (base64url); not a secret. */
  tokenHash: string;
  /** True once the push token is registered with the relay. */
  registered: boolean;
  /** The push token the relay holds for this browser, to notice when it changes. */
  pushToken?: string;
  /** Which registration the relay holds (see PUSH_VERSION in push.ts); unset on older records. */
  pushVersion?: number;
  /** When the pairing ends (ms since the epoch); null or unset means never (older records). */
  expiresAt?: number | null;
  /** Hash of the phone-only token, as the relay stores it (base64url); unset on older pairings. */
  phoneTokenHash?: string;
  /** Site hosts this browser was sent something for; kept only while the pairing has an end time. */
  sites?: string[];
  /** `{ pairKey, t, pt? }` as JSON, wrapped by the Keystore (no fingerprint needed to open it). */
  wrapped: string;
};

export type BrowserSecrets = {
  pairKey: string;
  /** Relay token (base64url). */
  t: string;
  /** Phone-only token that changes the end time (base64url); older pairings have none. */
  pt?: string;
};

function file(): File {
  return new File(`file://${appPaths.browsers}`);
}

function isBrowser(value: unknown): value is PairedBrowser {
  if (typeof value !== "object" || value === null) return false;
  const item = value as Record<string, unknown>;
  return (
    typeof item.rid === "string" &&
    typeof item.browserName === "string" &&
    typeof item.relayUrl === "string" &&
    typeof item.pairedAt === "number" &&
    typeof item.ePk === "string" &&
    typeof item.tokenHash === "string" &&
    typeof item.registered === "boolean" &&
    typeof item.wrapped === "string"
  );
}

/** The paired browsers, oldest first; empty when there are none or the file is unreadable. */
export function listBrowsers(): PairedBrowser[] {
  try {
    const f = file();
    if (!f.exists) return [];
    const parsed: unknown = JSON.parse(f.textSync());
    return Array.isArray(parsed) ? parsed.filter(isBrowser) : [];
  } catch {
    return [];
  }
}

function writeList(list: PairedBrowser[]): void {
  const f = file();
  f.create({ intermediates: true, overwrite: true });
  f.writeSync(JSON.stringify(list));
}

/** Wraps the secrets with the Keystore and adds the browser to the list. */
export async function saveBrowser(
  browser: Omit<PairedBrowser, "wrapped">,
  secrets: BrowserSecrets,
): Promise<void> {
  const wrapped = await wrapSecret(JSON.stringify(secrets));
  const rest = listBrowsers().filter((b) => b.rid !== browser.rid);
  writeList([...rest, { ...browser, wrapped }]);
}

/** Changes fields of one browser record; does nothing when it is gone. */
export function updateBrowser(
  rid: string,
  patch: Partial<
    Pick<
      PairedBrowser,
      | "registered"
      | "pushToken"
      | "pushVersion"
      | "browserName"
      | "lastUsedAt"
      | "expiresAt"
    >
  >,
): void {
  writeList(
    listBrowsers().map((b) => (b.rid === rid ? { ...b, ...patch } : b)),
  );
}

export const BROWSER_NAME_MAX = 40;

/** Renames a browser. Returns false (and changes nothing) when the trimmed name is empty. */
export function renameBrowser(rid: string, name: string): boolean {
  const trimmed = name.trim().slice(0, BROWSER_NAME_MAX);
  if (trimmed === "") return false;
  updateBrowser(rid, { browserName: trimmed });
  return true;
}

/** The client fields of a browser record, from what a hello or request carried. */
export function clientFields(
  client: ClientInfo | undefined,
): Pick<
  PairedBrowser,
  "clientBrowser" | "clientBrowserVersion" | "clientExtensionVersion"
> {
  return {
    ...(client?.browser ? { clientBrowser: client.browser } : {}),
    ...(client?.browserVersion
      ? { clientBrowserVersion: client.browserVersion }
      : {}),
    ...(client?.extensionVersion
      ? { clientExtensionVersion: client.extensionVersion }
      : {}),
  };
}

/**
 * Notes that an answer just reached this browser: last used and the count, in one write. With a
 * `host`, a timed pairing also remembers the site for its history. Never throws.
 */
export function markBrowserUsed(
  rid: string,
  now: number = Date.now(),
  host?: string,
): void {
  try {
    writeList(
      listBrowsers().map((b) => {
        if (b.rid !== rid) return b;
        const used = {
          ...b,
          lastUsedAt: now,
          sentCount: (b.sentCount ?? 0) + 1,
        };
        return host && typeof b.expiresAt === "number"
          ? { ...used, sites: addSite(b.sites ?? [], host) }
          : used;
      }),
    );
  } catch {
    // The list simply stays as it was.
  }
}

/** Stores the latest client info a request carried. A request without any leaves the stored one. Never throws. */
export function setBrowserClient(
  rid: string,
  client: ClientInfo | undefined,
): void {
  const fields = clientFields(client);
  if (Object.keys(fields).length === 0) return;
  try {
    writeList(
      listBrowsers().map((b) =>
        b.rid === rid
          ? {
              ...b,
              clientBrowser: undefined,
              clientBrowserVersion: undefined,
              clientExtensionVersion: undefined,
              ...fields,
            }
          : b,
      ),
    );
  } catch {
    // The list simply stays as it was.
  }
}

/** "Brave 1.86 with Zarkey 0.1.113", the known parts only; the pairing name when nothing is known. */
export function browserDescription(b: PairedBrowser): string {
  const browser = [b.clientBrowser, b.clientBrowserVersion]
    .filter(Boolean)
    .join(" ");
  const extension = b.clientExtensionVersion
    ? `Zarkey ${b.clientExtensionVersion}`
    : "";
  const text = [browser, extension].filter(Boolean).join(" with ");
  return text || (b.originalName ?? b.browserName);
}

/** Takes a browser off the list. */
export function removeBrowserRecord(rid: string): void {
  writeList(listBrowsers().filter((b) => b.rid !== rid));
}

/**
 * Ends a pairing on this phone: drops the record (and with it the wrapped secrets) and, when it
 * had an end time, keeps it in the history. Does nothing when the browser is already gone.
 * Never throws.
 */
export function endBrowser(
  rid: string,
  reason: EndReason,
  now: number = Date.now(),
): void {
  try {
    const browser = listBrowsers().find((b) => b.rid === rid);
    if (!browser) return;
    removeBrowserRecord(rid);
    if (typeof browser.expiresAt === "number") {
      appendBrowserHistory({
        rid,
        name: browser.browserName,
        pairedAt: browser.pairedAt,
        endedAt: endedAtFor(reason, browser.expiresAt, now),
        reason,
        sites: browser.sites ?? [],
      });
    }
  } catch {
    // The record stays; the next sweep or request tries again.
  }
}

/** Ends every browser whose end time has passed. Never throws. */
export function sweepEndedBrowsers(now: number = Date.now()): void {
  for (const browser of listBrowsers()) {
    if (isEnded(browser, now)) endBrowser(browser.rid, "time", now);
  }
}

export type EndTimeResult = "ok" | "no-phone-token" | "ended" | "failed";

/**
 * Changes when a browser's pairing ends. A browser the relay already knows is told first and the
 * record only changes when the relay accepted; one not yet registered just stores it (the
 * registration carries it). "ended" also drops the browser. Never throws.
 */
export async function setBrowserEndTime(
  rid: string,
  expiresAt: number | null,
): Promise<EndTimeResult> {
  try {
    const browser = listBrowsers().find((b) => b.rid === rid);
    if (!browser) return "ended";
    const secrets = await readBrowserSecrets(browser);
    if (!secrets.pt) return "no-phone-token";
    if (browser.registered) {
      try {
        await setPairingExpiry(browser.relayUrl, {
          rid,
          phoneToken: secrets.pt,
          expiresAt,
        });
      } catch (error) {
        if (error instanceof RelayRequestError) {
          if (error.status === 410 || error.code === "pairing_ended") {
            endBrowser(rid, "time");
            return "ended";
          }
          if (error.code === "bad_token") return "no-phone-token";
        }
        return "failed";
      }
    }
    updateBrowser(rid, { expiresAt });
    return "ok";
  } catch {
    return "failed";
  }
}

/** Opens the secrets of a browser. Shows no prompt. */
export async function readBrowserSecrets(
  browser: PairedBrowser,
): Promise<BrowserSecrets> {
  const parsed: unknown = JSON.parse(await unwrapSecret(browser.wrapped));
  if (
    typeof parsed !== "object" ||
    parsed === null ||
    typeof (parsed as BrowserSecrets).pairKey !== "string" ||
    typeof (parsed as BrowserSecrets).t !== "string"
  ) {
    throw new Error("Pairing secrets are unreadable");
  }
  return parsed as BrowserSecrets;
}

/** "12 Nov 2026" */
export function pairedDate(ms: number): string {
  return new Date(ms).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}
