import type { EntryView, Field } from "@zarkey/native";

const LOGIN_KEYS = ["login", "username", "user"] as const;

function indexOfKey(fields: Field[], name: string): number {
  return fields.findIndex(
    (field) => field.key.toLowerCase() === name.toLowerCase(),
  );
}

/**
 * The fields of an entry without the two the core already reports as `login` and `url`.
 * The core writes those back as `login` and `url`, so keeping them here would duplicate them.
 */
export function extraFields(entry: EntryView): Field[] {
  const skip = new Set<number>();
  for (const name of LOGIN_KEYS) {
    const at = indexOfKey(entry.fields, name);
    if (at >= 0) {
      skip.add(at);
      break;
    }
  }
  const url = indexOfKey(entry.fields, "url");
  if (url >= 0) skip.add(url);
  return entry.fields.filter((_, index) => !skip.has(index));
}

/** Groups of four to six digits are easier to read: "482913" becomes "482 913". */
export function formatCode(code: string): string {
  const half = Math.ceil(code.length / 2);
  return code.length >= 6 ? `${code.slice(0, half)} ${code.slice(half)}` : code;
}
