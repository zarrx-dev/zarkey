// The messages between the dropdown in a page's login boxes and the background.
// Like the card's, they come with their own check of the sender.

import type { PhoneInfo } from "./messages.ts";

/** What the focused box is for. */
export type BoxKind = "login" | "code" | "new-password" | "login-or-code";

/** What a row asks the phone for. */
export type Want = "login" | "code";

export type DropState =
  /** The rows to choose from. */
  | { kind: "menu" }
  | {
      kind: "waiting";
      number: number;
      phoneName: string;
      want: Want;
      matched: boolean;
      deadline: number;
    }
  /** How the last request from this page ended, shown above the rows. */
  | {
      kind: "ended";
      reason: "noanswer" | "denied" | "error";
      phoneId: string;
      phoneName: string;
      message: string;
      /** Absent when no phone was asked. */
      want?: Want;
    };

export interface DropView {
  /** Paired phones, the current one first. Never empty. */
  phones: PhoneInfo[];
  state: DropState;
  /** A request made elsewhere (popup, other tab, a save) is waiting, so no row can start one. */
  busy: boolean;
}

/** Page to background. */
export type DropMessage =
  /** A login box got focus. Answered with DropReply. */
  | { type: "drop:box" }
  /** The person opened the dropdown in this box. A held password (two-page sign-in) is filled now. */
  | { type: "drop:open"; box: BoxKind }
  | { type: "drop:fill"; phoneId: string; want: Want }
  | { type: "drop:cancel" }
  /** The ended message was closed. */
  | { type: "drop:dismiss" }
  /** Answered with DropPassword. */
  | { type: "drop:generate" }
  | { type: "drop:use"; password: string }
  | { type: "drop:hide" };

export interface DropReply {
  /** Null: show nothing here (no phone paired, switched off, or hidden on this site). */
  view: DropView | null;
  /** A held password was filled by this drop:open, so the dropdown stays closed. */
  filled?: boolean;
}
export interface DropPassword {
  password: string;
}

/** Background to page. `filled`: the request ended with a fill, close the dropdown. */
export interface DropUpdate {
  type: "drop:update";
  view: DropView | null;
  filled?: boolean;
}

/** Longer values are not a password or an id. */
const MAX_FIELD_LENGTH = 4096;

function text(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    value.length <= MAX_FIELD_LENGTH
  );
}

export function isDropMessageType(message: unknown): boolean {
  const type = (message as { type?: unknown } | null)?.type;
  return typeof type === "string" && type.startsWith("drop:");
}

/** The message with its known fields only, or null when one is wrong. */
export function parseDropMessage(message: unknown): DropMessage | null {
  const raw = message as Record<string, unknown> | null;
  switch (raw?.type) {
    case "drop:box":
    case "drop:cancel":
    case "drop:dismiss":
    case "drop:generate":
    case "drop:hide":
      return { type: raw.type };
    case "drop:open":
      return raw.box === "login" ||
        raw.box === "code" ||
        raw.box === "new-password" ||
        raw.box === "login-or-code"
        ? { type: raw.type, box: raw.box }
        : null;
    case "drop:fill":
      return text(raw.phoneId) && (raw.want === "login" || raw.want === "code")
        ? { type: raw.type, phoneId: raw.phoneId, want: raw.want }
        : null;
    case "drop:use":
      return text(raw.password)
        ? { type: raw.type, password: raw.password }
        : null;
    default:
      return null;
  }
}
