import type { Envelope } from "@zarkey/protocol";

/** Time limits, in milliseconds unless the name says otherwise. */
export const PAIR_CHANNEL_TTL_MS = 5 * 60_000;
export const REQUEST_TTL_MS = 60_000;
/** How long a delivered-or-expired request id is remembered to refuse replays. */
export const SEEN_TTL_MS = 10 * 60_000;
export const RATE_WINDOW_MS = 60 * 60_000;
export const RATE_LIMIT = 30;
/** An answer that has arrived but has not been collected yet is kept this long. */
export const ANSWER_GRACE_MS = 30_000;

export interface ChannelRow {
  c: string;
  hello: Envelope;
  phone: Envelope | null;
  expiresAt: number;
}

export interface PairingRow {
  rid: string;
  pushToken: string;
  tokenHash: string;
  created: number;
  lastUsed: number;
  /** The app presents the sign-in notification itself (data-only pushes). */
  selfPresent: boolean;
  /** When the pairing ends, in ms since the epoch. Null means never. */
  expiresAt: number | null;
  /** SHA-256 of the phone-only token; only that token may change expiresAt. Null for older pairings. */
  phoneTokenHash: string | null;
}

export interface RequestRow {
  q: string;
  rid: string;
  env: Envelope;
  answer: Envelope | null;
  expiresAt: number;
}

/**
 * Everything the relay keeps. Hosts implement this (SQLite on Node, Durable Object storage
 * later). Methods that must be atomic (createChannel, markSeen, takeHit) say so.
 */
export interface Store {
  /** Atomic. False when an unexpired channel with this id already exists. */
  createChannel(row: ChannelRow, now: number): Promise<boolean>;
  getChannel(c: string): Promise<ChannelRow | null>;
  /** Atomic. Stores the phone message once. */
  setChannelPhone(c: string, env: Envelope): Promise<"ok" | "exists">;
  deleteChannel(c: string): Promise<void>;

  /** Atomic. False when the rid is already taken. */
  insertPairing(row: PairingRow): Promise<boolean>;
  getPairing(rid: string): Promise<PairingRow | null>;
  updatePushToken(
    rid: string,
    pushToken: string,
    selfPresent?: boolean,
  ): Promise<void>;
  touchPairing(rid: string, now: number): Promise<void>;
  /** Deletes the pairing and every request of it. */
  deletePairing(rid: string): Promise<void>;
  /** Sets the end time; null means never. */
  setPairingExpiry(rid: string, expiresAt: number | null): Promise<void>;

  /** Atomic. False when the request id was seen and the memory has not expired. */
  markSeen(q: string, expiresAt: number, now: number): Promise<boolean>;
  isSeen(q: string, now: number): Promise<boolean>;

  /** Atomic. Records a hit and returns true while the rid is within the limit. */
  takeHit(
    rid: string,
    now: number,
    windowMs: number,
    limit: number,
  ): Promise<boolean>;

  putRequest(row: RequestRow): Promise<void>;
  getRequest(q: string): Promise<RequestRow | null>;
  /** Atomic. Stores the answer once and moves the expiry. */
  setAnswer(
    q: string,
    env: Envelope,
    expiresAt: number,
  ): Promise<"ok" | "exists" | "missing">;
  deleteRequest(q: string): Promise<void>;
  /**
   * Atomic. Marks the request's "done" push as taken and returns its rid, or null when it was
   * already taken or the request is gone. Guarantees one done push per request.
   */
  claimDone(q: string): Promise<string | null>;
  /** Atomic. Claims the done push of every request expired before `now` and returns them. */
  claimExpiredDone(now: number): Promise<{ q: string; rid: string }[]>;

  /** Removes everything that expired before `now`, including pairings whose end time has passed. */
  sweep(now: number): Promise<void>;
}

/** Shown by the system itself (older apps). */
export interface DisplayPushMessage {
  to: string;
  title: string;
  body: string;
  data: { q: string; rid: string };
  priority: "high";
  channelId: string;
  categoryId: string;
}

/** Wakes the app, which presents the notification itself. */
export interface DataPushMessage {
  to: string;
  data: { kind: "signin"; q: string; rid: string };
  priority: "high";
  _contentAvailable: true;
}

/** Tells the app a request has ended, so it takes its notification away. */
export interface DonePushMessage {
  to: string;
  data: { kind: "signin-done"; q: string };
  priority: "high";
  _contentAvailable: true;
}

/** Tells the app its pairing was removed, so it drops the pairing and its notification. */
export interface UnpairedPushMessage {
  to: string;
  data: { kind: "unpaired"; rid: string };
  priority: "high";
  _contentAvailable: true;
}

export type PushMessage =
  | DisplayPushMessage
  | DataPushMessage
  | DonePushMessage
  | UnpairedPushMessage;

export interface PushSender {
  /** Throws when the push could not be handed over. */
  send(message: PushMessage): Promise<void>;
}

export type LogLevel = "debug" | "info" | "warn" | "error";

/** Fields are plain metadata only. Never pass bodies, tokens or envelopes. */
export interface Logger {
  log(
    level: LogLevel,
    message: string,
    fields?: Record<string, string | number | boolean>,
  ): void;
}

export type WaitMessage =
  | { type: "phone"; env: Envelope }
  | { type: "answer"; env: Envelope }
  /** The request is still open; the connection stays up. */
  | { type: "progress"; env: Envelope }
  | { type: "timeout" }
  | { type: "error"; error: string };

/** The extension's open connection, as the core sees it. */
export interface WaitSink {
  send(message: WaitMessage): void;
  close(): void;
}

export class RelayError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, code: string) {
    super(code);
    this.status = status;
    this.code = code;
  }
}
