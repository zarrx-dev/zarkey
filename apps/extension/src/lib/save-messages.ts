// The messages between the content script on a web page and the background.
// They are apart from the popup's, with their own check of the sender.

import type { PhoneInfo } from "./messages.ts";

export type CardState = "offer" | "waiting" | "saved" | "denied" | "noanswer";

/** What the card on a page shows. Never holds a password. */
export interface CardView {
  id: string;
  state: CardState;
  /** The host where the login was submitted. */
  host: string;
  /** Empty when the page had none. */
  username: string;
  /** A generated password: only Save and close. */
  generated: boolean;
  /** The phone asked, once a request was made. */
  phoneName: string;
  /** The phones to choose from: only with two or more, and only where Save is offered. */
  phones: PhoneInfo[];
  /** The phone Save asks; empty when there is no choice. */
  phoneId: string;
  /** Epoch milliseconds: when the waiting request expires. */
  deadline: number;
  /** Epoch milliseconds: when the card goes away by itself. */
  expires: number;
  /** The card has appeared; it then shows on every page of the tab. */
  shown: boolean;
  /** Another request is waiting, so this card cannot start one. */
  busy: boolean;
}

export type PageMessage =
  /** A login as submitted. An empty password is the first page of two. */
  | { type: "card:submit"; username: string; password: string }
  /** A page loaded. */
  | { type: "card:ready" }
  /** No password field is left, so the card appears. */
  | { type: "card:show" }
  | {
      type: "card:save" | "card:close" | "card:never" | "card:cancel";
      id: string;
    }
  /** The phone chosen for this save only. */
  | { type: "card:phone"; id: string; phoneId: string };

/** What the card itself sends: each names its offer. */
export type CardMessage = Extract<PageMessage, { id: string }>;

export interface CardReply {
  card: CardView | null;
}

/** Background to page: the card changed. */
export interface CardUpdate {
  type: "card:update";
  card: CardView | null;
}

/** Longer values are not a login; the rules for a password are tighter still. */
const MAX_FIELD_LENGTH = 4096;

function text(value: unknown): value is string {
  return typeof value === "string" && value.length <= MAX_FIELD_LENGTH;
}

export function isPageMessageType(message: unknown): boolean {
  const type = (message as { type?: unknown } | null)?.type;
  return typeof type === "string" && type.startsWith("card:");
}

/** The message with its known fields only, or null when one is wrong. */
export function parsePageMessage(message: unknown): PageMessage | null {
  const raw = message as Record<string, unknown> | null;
  switch (raw?.type) {
    case "card:submit":
      return text(raw.username) && text(raw.password)
        ? { type: raw.type, username: raw.username, password: raw.password }
        : null;
    case "card:ready":
    case "card:show":
      return { type: raw.type };
    case "card:save":
    case "card:close":
    case "card:never":
    case "card:cancel":
      return text(raw.id) ? { type: raw.type, id: raw.id } : null;
    case "card:phone":
      return text(raw.id) && text(raw.phoneId)
        ? { type: raw.type, id: raw.id, phoneId: raw.phoneId }
        : null;
    default:
      return null;
  }
}
