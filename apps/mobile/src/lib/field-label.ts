/** "recovery-codes" shows as "Recovery Codes". The stored name is never changed. */
export function fieldLabel(key: string): string {
  return key
    .replace(/[-_]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");
}

/** The lines of a multiline field value, or one line for an ordinary value. */
export function valueLines(value: string): string[] {
  return value.split("\n");
}

export function isMultiline(value: string): boolean {
  return value.includes("\n");
}
