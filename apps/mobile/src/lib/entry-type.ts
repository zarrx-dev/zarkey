import type { Field } from "@zarkey/native";
import { siteIndex } from "./entry-path";
import {
  isDefaultLoginName,
  isEmailAddress,
  usernameFromName,
} from "./name-username";

/**
 * Wi-Fi and card entries are plain pass text told apart by their fields, so `pass` on a
 * computer reads them too. Wi-Fi: the first line is the password, plus `ssid:` and
 * `security:`. Card: the first line is the PIN, plus `number:`, `expiry:`, `name:` and `cvv:`.
 * The detection lives here, next to the field list the core already parsed.
 */
export type EntryKind =
  | "login"
  | "wifi"
  | "card"
  | "bank"
  | "note"
  | "server"
  | "api"
  | "id";

/**
 * More types, same plain text. Bank account: first line the netbanking password, then
 * `account:`, `ifsc:`, `customer id:`. Secure note: the whole note, first line first, under
 * `notes/`. Server: password, then `host:`, `port:`, `user:`, a private key in the notes part.
 * API key: the secret, then `key:` and `url:`. ID document: the number, then `document:`,
 * `name:`, `issued:`, `expiry:`.
 */
export const ID_DOCUMENTS = [
  "Aadhaar",
  "PAN",
  "Passport",
  "Driving licence",
  "Voter ID",
  "Other",
] as const;
export type IdDocument = (typeof ID_DOCUMENTS)[number];

export const SECURITY_OPTIONS = ["WPA2", "WPA3", "WEP", "Open"] as const;
export type Security = (typeof SECURITY_OPTIONS)[number];

const WIFI_KEYS = ["ssid", "security"] as const;
const CARD_KEYS = ["number", "expiry", "name", "cvv"] as const;
const BANK_KEYS = ["account", "ifsc", "customer id"] as const;
const SERVER_KEYS = ["host", "port", "user"] as const;
const API_KEYS = ["key", "url"] as const;
const ID_KEYS = ["document", "name", "issued", "expiry"] as const;

export type EntryTypeInfo = {
  kind: EntryKind;
  label: string;
  /** Name of the glyph in the icon set. */
  icon:
    | "user"
    | "wifi"
    | "card"
    | "vault"
    | "note"
    | "laptop"
    | "key"
    | "shield";
  /** Folder a new entry of this type starts in. */
  prefix: string;
  /** Title of the new-entry screen. */
  title: string;
};

/** The presets of the new-entry sheet, in order. */
export const ENTRY_TYPES: EntryTypeInfo[] = [
  {
    kind: "login",
    label: "Login",
    icon: "user",
    prefix: "",
    title: "New entry",
  },
  {
    kind: "wifi",
    label: "Wi-Fi",
    icon: "wifi",
    prefix: "wifi/",
    title: "New entry",
  },
  {
    kind: "card",
    label: "Card",
    icon: "card",
    prefix: "bank/",
    title: "New entry",
  },
  {
    kind: "bank",
    label: "Bank account",
    icon: "vault",
    prefix: "bank/",
    title: "New bank account",
  },
  {
    kind: "note",
    label: "Secure note",
    icon: "note",
    prefix: "notes/",
    title: "New secure note",
  },
  {
    kind: "server",
    label: "Server / SSH",
    icon: "laptop",
    prefix: "servers/",
    title: "New server / SSH",
  },
  {
    kind: "api",
    label: "API key",
    icon: "key",
    prefix: "api/",
    title: "New API key",
  },
  {
    kind: "id",
    label: "ID document",
    icon: "shield",
    prefix: "ids/",
    title: "New ID document",
  },
];

export function typeInfo(kind: EntryKind): EntryTypeInfo {
  return (
    ENTRY_TYPES.find((item) => item.kind === kind) ??
    (ENTRY_TYPES[0] as EntryTypeInfo)
  );
}

/** The document an `ids/` name starts with: "Driving licence" gives "ids/driving-licence". */
export function idPrefix(doc: string): string {
  return `ids/${doc.trim().toLowerCase().replace(/\s+/g, "-")}`;
}

/** Folder names that already stand for each type, the same aliases the path display uses. */
const TYPE_FOLDER_NAMES: Partial<Record<EntryKind, string[]>> = {
  wifi: ["wifi", "wi-fi"],
  card: ["bank", "banks", "card", "cards"],
  bank: ["bank", "banks", "card", "cards"],
  note: ["notes"],
  server: ["servers", "server", "ssh"],
  api: ["api"],
  id: ["ids", "id"],
};

/**
 * Where a new entry's name starts: the folder it was created in, then the type's own folder
 * unless the folder already has one. Examples: ("login", undefined, "work") gives "work/";
 * ("wifi", undefined, "personal") gives "personal/wifi/"; ("bank", undefined, "personal/bank")
 * gives "personal/bank/"; ("id", "Passport", "personal") gives "personal/ids/passport";
 * ("id", "PAN", "ids") gives "ids/pan". With no folder it is the type's plain prefix.
 */
export function startPath(
  kind: EntryKind,
  doc: string | undefined,
  folder: string | undefined,
): string {
  const base = (folder ?? "").split("/").filter(Boolean).join("/");
  const own =
    kind === "id"
      ? idPrefix(idDocumentOf(doc) ?? "Other")
      : typeInfo(kind).prefix;
  if (!base) return own;
  const names = TYPE_FOLDER_NAMES[kind];
  const has =
    names !== undefined &&
    base.split("/").some((part) => names.includes(part.trim().toLowerCase()));
  if (!has) return `${base}/${own}`;
  // The type folder is already there: keep only what follows it.
  return kind === "id" ? `${base}/${own.slice("ids/".length)}` : `${base}/`;
}

/** The document type named in a route param, or undefined. */
export function idDocumentOf(
  value: string | undefined,
): IdDocument | undefined {
  return ID_DOCUMENTS.find(
    (item) => item.toLowerCase() === (value ?? "").trim().toLowerCase(),
  );
}

function normal(key: string): string {
  return key.trim().toLowerCase();
}

/** The value of the first field with this name, without case. */
export function fieldValue(fields: Field[], name: string): string | undefined {
  return fields.find((field) => normal(field.key) === name)?.value;
}

/** Whether a folder segment (not the entry's own name) is called `notes`. */
export function inNotesFolder(path: string): boolean {
  return path
    .split("/")
    .slice(0, -1)
    .some((part) => part.trim().toLowerCase() === "notes");
}

const WIFI_FOLDERS = ["wifi", "wi-fi"];
const SERVER_FOLDERS = ["servers", "server", "ssh"];

/** Whether a folder segment (not the entry's own name) is one of these names. */
function inFolder(path: string, names: string[]): boolean {
  return path
    .split("/")
    .slice(0, -1)
    .some((part) => names.includes(part.trim().toLowerCase()));
}

/** The last segment of a path; empty for an empty path. */
export function lastSegment(path: string): string {
  return path.split("/").filter(Boolean).pop() ?? "";
}

/** The path without its last segment; empty for a single segment. */
export function parentPath(path: string): string {
  return path.split("/").filter(Boolean).slice(0, -1).join("/");
}

/** Two path parts joined with one slash; an empty part is left out. */
export function joinPath(base: string, name: string): string {
  return [base, name]
    .flatMap((part) => part.split("/"))
    .map((part) => part.trim())
    .filter(Boolean)
    .join("/");
}

export type IdentityKind =
  | "login"
  | "wifi"
  | "bank"
  | "server-user"
  | "server-host";

/**
 * The value that may live in the file name instead of inside the entry: the username of a
 * login, the network name of Wi-Fi, the customer ID of a bank account, the user or host of
 * a server. The field inside wins; otherwise the last path segment (the second-to-last for
 * a server host). A login or a host with nothing above the name gives an empty string, and so
 * does a login under a suggested name such as `login`.
 * Examples: identityOf({login: "bob", fields: []}, "github.com/alex", "login") gives "bob";
 * identityOf({fields: []}, "github.com/alex", "login") gives "alex";
 * identityOf({fields: []}, "servers/10.0.0.5/admin", "server-host") gives "10.0.0.5".
 */
export function identityOf(
  entry: { login?: string; fields: Field[] },
  path: string,
  kind: IdentityKind,
): string {
  const parts = path.split("/").filter(Boolean);
  const inside = (name: string) =>
    (fieldValue(entry.fields, name) ?? "").trim();
  const pick = (value: string | undefined, fallback: string) =>
    (value ?? "").trim() || fallback;
  switch (kind) {
    case "login":
      return pick(entry.login, parts.length > 1 ? usernameFromName(path) : "");
    case "wifi":
      return pick(inside("ssid"), parts.at(-1) ?? "");
    case "bank":
      return pick(inside("customer id"), parts.at(-1) ?? "");
    case "server-user":
      return pick(inside("user"), parts.at(-1) ?? "");
    case "server-host":
      return pick(inside("host"), parts.length > 1 ? (parts.at(-2) ?? "") : "");
  }
}

/** File names that stand for an account on a device, such as a router's `admin`. */
const ACCOUNT_NAMES = ["admin", "administrator", "root", "user"];

/** Whether an entry with no login field still reads as a login: a code, a site, an account name. */
function looksLikeLogin(path: string | undefined, otpUri?: string): boolean {
  if (otpUri?.trim()) return true;
  const parts = (path ?? "").split("/").filter(Boolean);
  const name = parts.at(-1) ?? "";
  return (
    siteIndex(parts) >= 0 ||
    isDefaultLoginName(name) ||
    isEmailAddress(name) ||
    ACCOUNT_NAMES.includes(name.toLowerCase())
  );
}

/**
 * Detection, first match wins: `ssid` is Wi-Fi, and so is any `security` field under a `wifi`
 * folder; a filled `number` with a filled `expiry` or `cvv` is a card; `account` with `ifsc` is
 * a bank account; `document` an ID; `host` a server (or `port` under a servers folder); a field
 * named exactly `key` an API key. What is left with no login, username, user or url field is a
 * secure note under a `notes` folder, else Wi-Fi when `security` is one of SECURITY_OPTIONS (so a
 * moved entry keeps its type) unless a one-time code, a website folder or an account name says
 * login; everything else is a login. Empty values count as absent
 * (except for `ssid` and a `security` under a `wifi` folder, which only have to be there).
 */
export function entryKind(
  fields: Field[],
  path?: string,
  otpUri?: string,
): EntryKind {
  if (fieldValue(fields, "ssid") !== undefined) return "wifi";
  const filled = (name: string) =>
    (fieldValue(fields, name) ?? "").trim() !== "";
  // The network name may be the file name: `security:` inside a `wifi` folder.
  if (
    path !== undefined &&
    fieldValue(fields, "security") !== undefined &&
    inFolder(path, WIFI_FOLDERS)
  ) {
    return "wifi";
  }
  if (filled("number") && (filled("expiry") || filled("cvv"))) return "card";
  if (filled("account") && filled("ifsc")) return "bank";
  if (filled("document")) return "id";
  if (filled("host")) return "server";
  // The host may be the folder name: `port:` inside a servers folder.
  if (path !== undefined && filled("port") && inFolder(path, SERVER_FOLDERS)) {
    return "server";
  }
  if (filled("key")) return "api";
  const loginLike = ["login", "username", "user", "url"].some(filled);
  if (loginLike) return "login";
  if (path !== undefined && inNotesFolder(path)) return "note";
  // Moved out of its `wifi` folder: a known security value still says Wi-Fi.
  if (!isSecurity(fieldValue(fields, "security"))) return "login";
  return looksLikeLogin(path, otpUri) ? "login" : "wifi";
}

/** The fields that are not part of the type: the first of each typed key is dropped. */
export function untypedFields(fields: Field[], kind: EntryKind): Field[] {
  if (kind === "note") return [];
  const keys: readonly string[] =
    kind === "wifi"
      ? WIFI_KEYS
      : kind === "card"
        ? CARD_KEYS
        : kind === "bank"
          ? BANK_KEYS
          : kind === "server"
            ? SERVER_KEYS
            : kind === "api"
              ? API_KEYS
              : kind === "id"
                ? ID_KEYS
                : [];
  const dropped = new Set<string>();
  return fields.filter((field) => {
    const key = normal(field.key);
    if (!keys.includes(key) || dropped.has(key)) return true;
    dropped.add(key);
    return false;
  });
}

/** The option a value names, without case and outer spaces. */
function securityOption(value: string | undefined): Security | undefined {
  return SECURITY_OPTIONS.find(
    (option) => option.toLowerCase() === (value ?? "").trim().toLowerCase(),
  );
}

function isSecurity(value: string | undefined): boolean {
  return securityOption(value) !== undefined;
}

/** The security of a Wi-Fi entry; an unknown or missing value counts as WPA2. */
export function securityOf(value: string | undefined): Security {
  return securityOption(value) ?? "WPA2";
}

function escapeWifi(text: string): string {
  return text.replace(/([\\;,:"])/g, "\\$1");
}

/**
 * The standard Wi-Fi join string phone cameras understand. WPA2 and WPA3 are `WPA`, an open
 * network is `nopass` without a password. Examples:
 * wifiQrText("HomeNet", "WPA2", "pw") -> `WIFI:T:WPA;S:HomeNet;P:pw;H:false;;`
 * wifiQrText("Cafe", "Open", "") -> `WIFI:T:nopass;S:Cafe;H:false;;`
 * wifiQrText("a;b", "WEP", "x:y") -> `WIFI:T:WEP;S:a\;b;P:x\:y;H:false;;`
 */
export function wifiQrText(
  ssid: string,
  security: Security,
  password: string,
): string {
  const type =
    security === "Open" ? "nopass" : security === "WEP" ? "WEP" : "WPA";
  const pass = type === "nopass" ? "" : `P:${escapeWifi(password)};`;
  return `WIFI:T:${type};S:${escapeWifi(ssid)};${pass}H:false;;`;
}

/** Digits of a card number, without spaces or dashes. */
export function cardDigits(number: string): string {
  return number.replace(/\D/g, "");
}

export function lastFour(number: string): string {
  return cardDigits(number).slice(-4);
}

/** Digits typed into an expiry box become MM/YY: "0829" gives "08/29". */
export function formatExpiry(input: string): string {
  const digits = input.replace(/\D/g, "").slice(0, 4);
  return digits.length > 2
    ? `${digits.slice(0, 2)}/${digits.slice(2)}`
    : digits;
}

/** "4111111111111111" becomes "4111 1111 1111 1111". */
export function groupCardNumber(number: string): string {
  return (cardDigits(number).match(/.{1,4}/g) ?? []).join(" ");
}

/** The last four characters of an account or document number, without spaces. */
export function lastFourChars(value: string): string {
  return value.replace(/\s+/g, "").slice(-4);
}

/** A number with only its last four characters visible: "AB1234567" gives "•••• • 4567". */
export function maskTail(value: string): string {
  const clean = value.replace(/\s+/g, "");
  const hidden = Math.max(clean.length - 4, 4);
  const groups = ("•".repeat(hidden).match(/.{1,4}/g) ?? []).join(" ");
  return `${groups} ${clean.slice(-4)}`.trim();
}

export type CardNetwork =
  | "visa"
  | "mastercard"
  | "amex"
  | "rupay"
  | "discover"
  | "diners"
  | "jcb";

/**
 * The network from the number's first digits, or null. Examples: "4111..." gives visa,
 * "5500..." and "2221..." mastercard, "3714..." amex, "6521..." and "6011..." discover,
 * "6076..." and "8123..." rupay, "3056..." diners, "3530..." jcb.
 */
export function cardNetwork(number: string): CardNetwork | null {
  const d = cardDigits(number);
  const p = (n: number) => Number(d.slice(0, n));
  if (d.startsWith("4")) return "visa";
  if (d.length >= 2 && p(2) >= 51 && p(2) <= 55) return "mastercard";
  if (d.length >= 4 && p(4) >= 2221 && p(4) <= 2720) return "mastercard";
  if (d.startsWith("34") || d.startsWith("37")) return "amex";
  if (d.startsWith("6011") || d.startsWith("65")) return "discover";
  if (d.length >= 3 && p(3) >= 644 && p(3) <= 649) return "discover";
  if (d.startsWith("508") || d.startsWith("60")) return "rupay";
  if (d.startsWith("81") || d.startsWith("82")) return "rupay";
  if (d.startsWith("36") || d.startsWith("38")) return "diners";
  if (d.length >= 3 && p(3) >= 300 && p(3) <= 305) return "diners";
  if (d.length >= 4 && p(4) >= 3528 && p(4) <= 3589) return "jcb";
  return null;
}

/** Digits grouped for display: Amex 4-6-5, others 4-4-4-4. */
export function groupByNetwork(number: string): string {
  const d = cardDigits(number);
  if (cardNetwork(d) === "amex") {
    return [d.slice(0, 4), d.slice(4, 10), d.slice(10)]
      .filter(Boolean)
      .join(" ");
  }
  return groupCardNumber(d);
}

/** The number with only the last four digits visible, on one line. */
export function maskCardNumber(number: string): string {
  const last = lastFour(number);
  return last ? `•••• •••• •••• ${last}` : "••••";
}
