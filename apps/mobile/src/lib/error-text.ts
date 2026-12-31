/** What follows the first ": " of a core error message; it may hold ": " itself. */
export function errorDetail(message: string): string {
  return message.split(": ").slice(1).join(": ");
}

export function keyExpiredText(message: string): string {
  const who = errorDetail(message);
  return who ? `The key of ${who} has expired.` : "A key has expired.";
}

export function keyRevokedText(message: string): string {
  const who = errorDetail(message);
  return who
    ? `The key of ${who} has been revoked.`
    : "A key has been revoked.";
}

/** The text for a recipient key that cannot be encrypted to; undefined for other errors. */
export function unusableKeyText(
  kind: string,
  message: string,
): string | undefined {
  if (kind === "key-expired") return keyExpiredText(message);
  if (kind === "key-revoked") return keyRevokedText(message);
  return undefined;
}

export function isUnusableKey(kind: string): boolean {
  return unusableKeyText(kind, "") !== undefined;
}
