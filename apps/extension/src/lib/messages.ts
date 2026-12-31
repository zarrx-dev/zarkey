import type { PendingSummary } from "./pending.ts";
import type { PopupState } from "./state.ts";

export type PageProbe =
  | { status: "login"; origin: string }
  | { status: "identifier"; origin: string }
  | { status: "code"; origin: string }
  | { status: "signup"; origin: string }
  /** A held password was filled on this probe; the result is in the view. */
  | { status: "filled"; origin: string }
  /** Nothing recognised, but the cursor is in a plain text box. */
  | { status: "unrecognised-box"; origin: string }
  | { status: "no-login"; origin: string | null }
  | { status: "unsupported" };

/** Popup to background. */
export type Request =
  | { type: "view" }
  | { type: "probe" }
  | { type: "start-pairing" }
  | { type: "fill"; want?: "login" | "code" }
  /** Keep a generated password in "Not saved yet" and fill it into the page. */
  | { type: "use-password"; password: string }
  | { type: "save"; id: string }
  /** Answered with the password itself, for the clipboard only. */
  | { type: "copy-password"; id: string }
  | { type: "discard"; id: string }
  | { type: "cancel" }
  | { type: "reset" }
  | { type: "unpair"; id: string }
  | { type: "select-phone"; id: string }
  | { type: "rename-phone"; id: string; name: string }
  /** Development builds only: aim the page lookup at a tab by its origin. */
  | { type: "dev:target"; origin: string };

export interface PhoneInfo {
  id: string;
  /** The display name: the custom name, else the name as paired. */
  name: string;
}

export interface View {
  state: PopupState;
  /** The relay new pairings will use. */
  relayUrl: string;
  /** The relay the existing pairings use (the first phone's), or null when none are paired. */
  pairedRelayUrl: string | null;
  /** Paired phones, oldest first. */
  phones: PhoneInfo[];
  currentPhoneId: string | null;
  /** The pairing QR text, only while pairing. */
  qr: string | null;
  /** A request is waiting in another tab, so this tab cannot start one. */
  busy: boolean;
  /** Logins not saved yet, oldest first; never with their passwords. */
  pending: PendingSummary[];
  /** The "Offer to save logins" switch as it shows. */
  offerSave: boolean;
  /** Sites on "Never save on". */
  neverSave: string[];
  /** The "Show in login boxes" switch as it shows. */
  showInBoxes: boolean;
  /** Sites on "Hidden on". */
  hiddenOn: string[];
}

export async function send<T>(request: Request): Promise<T> {
  return (await chrome.runtime.sendMessage(request)) as T;
}
