import { describeRecipients } from "@zarkey/native";
import { File } from "expo-file-system";
import { readPhoneKey, readRecipients } from "../features/settings/keys-data";
import { directoryExists } from "./files";
import { appPaths } from "./paths";
import {
  normalizeFingerprint,
  parseTrustedFile,
  seedFingerprints,
  type TrustedFile,
  untrustedRecipients,
} from "./trusted-keys-logic";

/** A store recipient that arrived without this phone trusting it. */
export type NewKey = {
  /** The line as written in .gpg-id. */
  id: string;
  /** Upper-case hex. */
  fingerprint: string;
  name: string;
};

function file(): File {
  return new File(`file://${appPaths.trustedKeys}`);
}

const EMPTY: TrustedFile = { fingerprints: [], firstSeen: {} };

/**
 * "missing" when there is no file; "unreadable" when there is one that cannot be read or
 * parsed. An unreadable file is never re-seeded: it counts as an empty list (only this
 * phone's own key is trusted) until a write replaces it.
 */
function read(): TrustedFile | "missing" | "unreadable" {
  try {
    const f = file();
    if (!f.exists) return "missing";
    return parseTrustedFile(f.textSync()) ?? "unreadable";
  } catch {
    return "unreadable";
  }
}

/** The list as stored; empty (fail closed) when the file is missing or unreadable. */
function load(): TrustedFile {
  const data = read();
  return typeof data === "string" ? EMPTY : data;
}

function save(data: TrustedFile): void {
  const f = file();
  f.create({ intermediates: true, overwrite: true });
  f.writeSync(JSON.stringify(data));
}

/**
 * Creates the trusted list when there is none yet, from the store's recipients and this
 * phone's own key. Run before the first sync, and right after setup creates or clones the
 * store, so only keys that arrive later count as new. Never throws.
 */
export function ensureTrustedSeeded(): void {
  try {
    if (read() !== "missing" || !directoryExists(appPaths.store)) return;
    const own = readPhoneKey()?.fingerprint;
    // A store that cannot be read yet is tried again next time, not seeded empty.
    const recipients = describeRecipients(appPaths.store, undefined);
    save({
      fingerprints: seedFingerprints(
        recipients.map((info) => info.fingerprint),
        own,
      ),
      firstSeen: {},
    });
  } catch {
    // Seeding is retried on the next store load.
  }
}

/** Trusted fingerprints, upper case; always includes this phone's own key. */
export function trustedFingerprints(): string[] {
  ensureTrustedSeeded();
  return seedFingerprints(load().fingerprints, readPhoneKey()?.fingerprint);
}

export function addTrusted(fingerprint: string): void {
  // A first write must not stand in for the seed.
  ensureTrustedSeeded();
  const data = load();
  save({
    ...data,
    fingerprints: seedFingerprints(
      [...data.fingerprints, fingerprint],
      readPhoneKey()?.fingerprint,
    ),
  });
}

export function removeTrusted(fingerprint: string): void {
  const clean = normalizeFingerprint(fingerprint);
  // No file yet: nothing to remove, and seeding later will not see the key.
  if (read() === "missing") return;
  const data = load();
  const { [clean]: _gone, ...firstSeen } = data.firstSeen;
  save({
    fingerprints: seedFingerprints(
      data.fingerprints.filter((value) => value !== clean),
      readPhoneKey()?.fingerprint,
    ),
    firstSeen,
  });
}

/** When this phone first saw the key (milliseconds since the epoch), or null. */
export function firstSeenOf(fingerprint: string): number | null {
  return load().firstSeen[normalizeFingerprint(fingerprint)] ?? null;
}

/** Store recipients this phone does not trust yet; notes when each was first seen. */
export function findNewKeys(): NewKey[] {
  if (!directoryExists(appPaths.store)) return [];
  ensureTrustedSeeded();
  // A missing or unreadable file is never written from here; it counts as an empty list.
  const stored = read();
  const data = load();
  const found = untrustedRecipients(
    readRecipients(readPhoneKey()),
    data.fingerprints,
  );
  const now = Date.now();
  const firstSeen = { ...data.firstSeen };
  let changed = false;
  const keys: NewKey[] = [];
  for (const recipient of found) {
    const fingerprint = normalizeFingerprint(recipient.fingerprint ?? "");
    if (firstSeen[fingerprint] === undefined) {
      firstSeen[fingerprint] = now;
      changed = true;
    }
    keys.push({
      id: recipient.id,
      fingerprint,
      name: recipient.userId ?? recipient.shortId,
    });
  }
  if (changed && typeof stored !== "string") {
    try {
      save({ ...data, firstSeen });
    } catch {
      // The time is shown from the next successful write.
    }
  }
  return keys;
}
