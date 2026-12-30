/** What follows the first ": " of a core error message; it may hold ": " itself. */
export function errorDetail(message: string): string {
  return message.split(": ").slice(1).join(": ");
}

export function keyExpiredText(message: string): string {
  const who = errorDetail(message);
  return who ? `The key of ${who} has expired.` : "A key has expired.";
}
