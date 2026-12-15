/** What the trusted keys file holds: upper-case fingerprints, and when each new key was first seen. */
export type TrustedFile = {
  fingerprints: string[];
  firstSeen: Record<string, number>;
};

/** Upper-case hex without spaces, so every spelling of a fingerprint compares equal. */
export function normalizeFingerprint(fingerprint: string): string {
  return fingerprint.replace(/\s+/g, "").toUpperCase();
}

/** The name part of a key's user id ("Ann <ann@x.org>" gives "Ann"); the whole id when no name is left, then the short id. */
export function keyDisplayName(
  userId: string | null | undefined,
  shortId?: string | null,
): string | null {
  const name = userId?.replace(/\s*<[^>]*>$/, "").trim();
  return name || userId?.trim() || shortId || null;
}

function uniqueFingerprints(values: Iterable<string | null | undefined>) {
  const found = new Set<string>();
  for (const value of values) {
    if (!value) continue;
    const clean = normalizeFingerprint(value);
    if (clean) found.add(clean);
  }
  return [...found];
}

/** The first list of trusted keys: the store's current recipients and this phone's own key. */
export function seedFingerprints(
  recipientFingerprints: Array<string | null | undefined>,
  ownFingerprint: string | null | undefined,
): string[] {
  return uniqueFingerprints([...recipientFingerprints, ownFingerprint]);
}

/** Reads the file's text; null when it is not the expected shape. */
export function parseTrustedFile(text: string): TrustedFile | null {
  try {
    const parsed: unknown = JSON.parse(text);
    if (typeof parsed !== "object" || parsed === null) return null;
    const record = parsed as Record<string, unknown>;
    if (!Array.isArray(record.fingerprints)) return null;
    const fingerprints = uniqueFingerprints(
      record.fingerprints.filter(
        (value): value is string => typeof value === "string",
      ),
    );
    const firstSeen: Record<string, number> = {};
    if (typeof record.firstSeen === "object" && record.firstSeen !== null) {
      for (const [key, value] of Object.entries(record.firstSeen)) {
        if (typeof value === "number" && Number.isFinite(value)) {
          firstSeen[normalizeFingerprint(key)] = value;
        }
      }
    }
    return { fingerprints, firstSeen };
  } catch {
    return null;
  }
}

/** The recipients that are neither this phone nor on the trusted list. */
export function untrustedRecipients<
  T extends { fingerprint?: string | null; isMe: boolean },
>(recipients: T[], trusted: string[]): T[] {
  const known = new Set(trusted.map(normalizeFingerprint));
  return recipients.filter(
    (recipient) =>
      !recipient.isMe &&
      !!recipient.fingerprint &&
      !known.has(normalizeFingerprint(recipient.fingerprint)),
  );
}
