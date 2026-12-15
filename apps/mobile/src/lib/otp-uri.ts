/** The parts of an `otpauth://totp/...` link that the one-time code sheet edits. */
export type OtpParts = {
  issuer: string;
  account: string;
  /** The secret as written; see {@link normalizeSecret}. */
  secret: string;
  digits: number;
  period: number;
  /** Upper case, for example SHA1. */
  algorithm: string;
  /** Other query parameters, kept as written so a rebuilt link does not lose them. */
  extras: string[];
};

export const DEFAULT_DIGITS = 6;
export const DEFAULT_PERIOD = 30;
export const DEFAULT_ALGORITHM = "SHA1";

/** A blank code with the default digits, period and algorithm. */
export const EMPTY_OTP: OtpParts = {
  issuer: "",
  account: "",
  secret: "",
  digits: DEFAULT_DIGITS,
  period: DEFAULT_PERIOD,
  algorithm: DEFAULT_ALGORITHM,
  extras: [],
};

/**
 * The secret in its canonical form: upper case, without spaces, dashes or `=` padding.
 *
 * @example
 * normalizeSecret("jbsw y3dp-ehpk 3pxp==") // "JBSWY3DPEHPK3PXP"
 */
export function normalizeSecret(secret: string): string {
  return secret
    .replace(/[\s-]+/g, "")
    .replace(/=+$/, "")
    .toUpperCase();
}

/** Whether the secret is base32 (A-Z and 2-7) once normalised, and not empty. */
export function isValidSecret(secret: string): boolean {
  return /^[A-Z2-7]+$/.test(normalizeSecret(secret));
}

function decode(text: string): string {
  try {
    return decodeURIComponent(text.replace(/\+/g, " "));
  } catch {
    return text;
  }
}

/**
 * Builds the link. Digits 6, period 30 and SHA1 are left out as they are the defaults;
 * the label is `Issuer:Account`, or just `Account` without an issuer.
 *
 * @example
 * buildOtpUri({ ...EMPTY_OTP, issuer: "GitHub", account: "alex-dev", secret: "jbsw y3dp" })
 * // "otpauth://totp/GitHub:alex-dev?secret=JBSWY3DP&issuer=GitHub"
 * @example
 * buildOtpUri({ ...EMPTY_OTP, account: "a b", secret: "JBSWY3DP", digits: 8, period: 60, algorithm: "SHA256" })
 * // "otpauth://totp/a%20b?secret=JBSWY3DP&digits=8&period=60&algorithm=SHA256"
 */
export function buildOtpUri(parts: OtpParts): string {
  const issuer = parts.issuer.trim();
  const account = parts.account.trim();
  const label = issuer
    ? `${encodeURIComponent(issuer)}:${encodeURIComponent(account)}`
    : encodeURIComponent(account);
  const query = [`secret=${normalizeSecret(parts.secret)}`];
  if (issuer) query.push(`issuer=${encodeURIComponent(issuer)}`);
  if (parts.digits !== DEFAULT_DIGITS) query.push(`digits=${parts.digits}`);
  if (parts.period !== DEFAULT_PERIOD) query.push(`period=${parts.period}`);
  if (parts.algorithm !== DEFAULT_ALGORITHM) {
    query.push(`algorithm=${encodeURIComponent(parts.algorithm)}`);
  }
  query.push(...parts.extras);
  return `otpauth://totp/${label}?${query.join("&")}`;
}

/**
 * Reads a totp link into its parts, or returns null when it is not one. The secret is
 * normalised but not checked; use {@link isValidSecret}. The `issuer` parameter wins over
 * the label prefix. Parameters other than secret, issuer, digits, period and algorithm go
 * to `extras` untouched.
 *
 * @example
 * parseOtpUri("otpauth://totp/GitHub:alex-dev?secret=JBSWY3DP&issuer=GitHub&digits=8")
 * // { issuer: "GitHub", account: "alex-dev", secret: "JBSWY3DP", digits: 8, period: 30,
 * //   algorithm: "SHA1", extras: [] }
 * @example
 * parseOtpUri("otpauth://hotp/x?secret=JBSWY3DP") // null
 */
export function parseOtpUri(link: string): OtpParts | null {
  const match = /^otpauth:\/\/totp\/([^?#]*)(?:\?([^#]*))?/i.exec(link.trim());
  if (!match) return null;
  const label = decode(match[1] ?? "");
  const colon = label.indexOf(":");
  let issuer = colon >= 0 ? label.slice(0, colon).trim() : "";
  const account = (colon >= 0 ? label.slice(colon + 1) : label).trim();
  const parts: OtpParts = { ...EMPTY_OTP, account, extras: [] };
  for (const pair of (match[2] ?? "").split("&")) {
    if (!pair) continue;
    const eq = pair.indexOf("=");
    const key = (eq >= 0 ? pair.slice(0, eq) : pair).toLowerCase();
    const value = eq >= 0 ? decode(pair.slice(eq + 1)) : "";
    if (key === "secret") parts.secret = normalizeSecret(value);
    else if (key === "issuer") issuer = value.trim();
    else if (key === "digits") parts.digits = Number(value) || DEFAULT_DIGITS;
    else if (key === "period") parts.period = Number(value) || DEFAULT_PERIOD;
    else if (key === "algorithm") {
      parts.algorithm = value.trim().toUpperCase() || DEFAULT_ALGORITHM;
    } else parts.extras.push(pair);
  }
  parts.issuer = issuer;
  return parts;
}

/** Whether the text is a totp link with a usable secret. */
export function isValidOtpUri(link: string): boolean {
  const parts = parseOtpUri(link);
  return parts !== null && isValidSecret(parts.secret);
}
