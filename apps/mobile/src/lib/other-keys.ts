import { File } from "expo-file-system";
import { readTextFile } from "./files";
import { appPaths } from "./paths";

/** A secret key imported onto this phone besides its own phone key. */
export type OtherKey = {
  /** Upper-case hex fingerprint of the primary key. */
  fingerprint: string;
  /** Primary user id; empty when the key has none. */
  userId: string;
  /** Milliseconds since the epoch. */
  importedAt: number;
  /** Armored public key, for sharing. */
  publicKey: string;
};

function fileOf(path: string): File {
  return new File(`file://${path}`);
}

function secretPath(fingerprint: string): string {
  return `${appPaths.otherKeysDir}/${fingerprint.replace(/[^0-9A-Fa-f]/g, "").toUpperCase()}.asc`;
}

function isOtherKey(value: unknown): value is OtherKey {
  if (typeof value !== "object" || value === null) return false;
  const item = value as Record<string, unknown>;
  return (
    typeof item.fingerprint === "string" &&
    typeof item.userId === "string" &&
    typeof item.importedAt === "number" &&
    typeof item.publicKey === "string"
  );
}

/** The imported keys, oldest first; empty when there are none or the list is unreadable. */
export function listOtherKeys(): OtherKey[] {
  try {
    const file = fileOf(appPaths.otherKeysIndex);
    if (!file.exists) return [];
    const parsed: unknown = JSON.parse(file.textSync());
    return Array.isArray(parsed) ? parsed.filter(isOtherKey) : [];
  } catch {
    return [];
  }
}

function writeText(path: string, text: string): void {
  const file = fileOf(path);
  file.create({ intermediates: true, overwrite: true });
  file.writeSync(text);
}

/** Saves the secret key (already protected by the phone passphrase) and adds it to the list. */
export function saveOtherKey(key: OtherKey, secretKey: string): void {
  writeText(secretPath(key.fingerprint), secretKey);
  const rest = listOtherKeys().filter((k) => k.fingerprint !== key.fingerprint);
  writeText(appPaths.otherKeysIndex, JSON.stringify([...rest, key]));
}

/** Deletes the secret key and takes it off the list. */
export function removeOtherKey(fingerprint: string): void {
  const rest = listOtherKeys().filter((k) => k.fingerprint !== fingerprint);
  writeText(appPaths.otherKeysIndex, JSON.stringify(rest));
  try {
    const file = fileOf(secretPath(fingerprint));
    if (file.exists) file.delete();
  } catch {
    // The list no longer names it; nothing reads a stray file.
  }
}

/** Fingerprint and armored secret key of every imported key whose file can be read. */
export async function readOtherSecretKeyEntries(): Promise<
  { fingerprint: string; secretKey: string }[]
> {
  const entries: { fingerprint: string; secretKey: string }[] = [];
  for (const key of listOtherKeys()) {
    try {
      entries.push({
        fingerprint: key.fingerprint,
        secretKey: await readTextFile(secretPath(key.fingerprint)),
      });
    } catch {
      // A missing file is skipped, as in readOtherSecretKeys.
    }
  }
  return entries;
}

/** Replaces the saved secret key of an imported key (same list entry, new armored text). */
export function writeOtherSecretKey(
  fingerprint: string,
  secretKey: string,
): void {
  writeText(secretPath(fingerprint), secretKey);
}

/** The armored secret keys of every imported key whose file can be read. */
export async function readOtherSecretKeys(): Promise<string[]> {
  const keys: string[] = [];
  for (const key of listOtherKeys()) {
    try {
      keys.push(await readTextFile(secretPath(key.fingerprint)));
    } catch {
      // A missing file is skipped; the other keys still open entries.
    }
  }
  return keys;
}
