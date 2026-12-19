import { fieldLabel } from "../../lib/field-label";

/** The core names the password `password` and the one-time code `otp`. */
export function differenceLabel(key: string): string {
  if (key === "password") return "Password";
  if (key === "otp") return "One-time code";
  return fieldLabel(key);
}

/** Lower case, for the line under a conflict row. */
export function differenceWord(key: string): string {
  return differenceLabel(key).toLowerCase();
}

const SECRET_WORDS = /pass|pwd|secret|pin|token|cvv|key|code|seed|recovery/i;

/** Whether a value is masked until the eye is tapped. */
export function isSecretField(key: string): boolean {
  return key === "password" || key === "otp" || SECRET_WORDS.test(key);
}

export function countText(count: number, one: string, many: string): string {
  return count === 1 ? `1 ${one}` : `${count} ${many}`;
}
