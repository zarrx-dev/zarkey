import {
  AnswerPost,
  B64Id,
  B64Token,
  b64urlDecode,
  CancelRequest,
  type Envelope,
  PairingHelloPost,
  PairingPhonePost,
  type PairingStatus,
  ProgressPost,
  RegisterPush,
  RemovePairing,
  RequestPost,
  SetPairingExpiry,
  UpdatePush,
} from "@zarkey/protocol";
import {
  ANSWER_GRACE_MS,
  type Logger,
  PAIR_CHANNEL_TTL_MS,
  type PairingRow,
  type PushSender,
  RATE_LIMIT,
  RATE_WINDOW_MS,
  REQUEST_TTL_MS,
  RelayError,
  type RequestRow,
  SEEN_TTL_MS,
  type Store,
  type WaitMessage,
  type WaitSink,
} from "./types.ts";

export interface RelayOptions {
  store: Store;
  push: PushSender;
  logger: Logger;
  /** Injectable clock, milliseconds since the epoch. */
  now?: () => number;
  /** Lets hosts keep background work (the push call) alive after the response. */
  waitUntil?: (promise: Promise<unknown>) => void;
}

interface Waiter {
  sink: WaitSink;
  timer: ReturnType<typeof setTimeout>;
}

const DUMMY_HASH = new Uint8Array(32);

/** Decodes a stored hash; a missing or unreadable one becomes the dummy so timing does not reveal it. */
function storedHash(stored: string | null): Uint8Array {
  if (stored === null) {
    return DUMMY_HASH;
  }
  try {
    return b64urlDecode(stored);
  } catch {
    return DUMMY_HASH;
  }
}

function equalBytes(a: Uint8Array, b: Uint8Array): boolean {
  let diff = a.length ^ b.length;
  const n = Math.max(a.length, b.length);
  for (let i = 0; i < n; i++) {
    diff |= (a[i] ?? 0) ^ (b[i] ?? 0);
  }
  return diff === 0;
}

async function sha256(text: string): Promise<Uint8Array> {
  const bytes = b64urlDecode(text) as Uint8Array<ArrayBuffer>;
  return new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
}

function deliver(sink: WaitSink, message: WaitMessage): void {
  try {
    sink.send(message);
  } catch {
    // The connection is gone; nothing to do.
  }
  try {
    sink.close();
  } catch {
    // Already closed.
  }
}

export class Relay {
  private readonly store: Store;
  private readonly push: PushSender;
  private readonly logger: Logger;
  private readonly now: () => number;
  private readonly waitUntil: (promise: Promise<unknown>) => void;
  private readonly waiters = new Map<string, Set<Waiter>>();
  private readonly expiryTimers = new Map<
    string,
    ReturnType<typeof setTimeout>
  >();
  /** Requests that have had their one progress message, each with the timer that forgets it. */
  private readonly progressed = new Map<
    string,
    ReturnType<typeof setTimeout>
  >();

  constructor(options: RelayOptions) {
    this.store = options.store;
    this.push = options.push;
    this.logger = options.logger;
    this.now = options.now ?? Date.now;
    this.waitUntil =
      options.waitUntil ??
      ((p) => {
        void p;
      });
  }

  // Pairing channel

  async pairHello(input: unknown): Promise<void> {
    const body = parse(PairingHelloPost, input);
    const now = this.now();
    const created = await this.store.createChannel(
      {
        c: body.c,
        hello: body.env,
        phone: null,
        expiresAt: now + PAIR_CHANNEL_TTL_MS,
      },
      now,
    );
    if (!created) {
      throw new RelayError(409, "exists");
    }
  }

  async getHello(c: string): Promise<Envelope> {
    const channel = await this.liveChannel(parseId(c));
    return channel.hello;
  }

  async pairPhone(input: unknown): Promise<void> {
    const body = parse(PairingPhonePost, input);
    await this.liveChannel(body.c);
    const result = await this.store.setChannelPhone(body.c, body.env);
    if (result === "exists") {
      throw new RelayError(409, "exists");
    }
    const waiting = this.waiters.get(`pair:${body.c}`);
    if (waiting && waiting.size > 0) {
      await this.store.deleteChannel(body.c);
      this.flush(`pair:${body.c}`, { type: "phone", env: body.env });
    }
  }

  /** Returns a cancel function for the host to call when the connection closes. */
  async waitPair(c: string, sink: WaitSink): Promise<() => void> {
    const channel = await this.store.getChannel(parseId(c));
    const now = this.now();
    if (!channel || channel.expiresAt <= now) {
      deliver(sink, { type: "error", error: "not_found" });
      return () => {};
    }
    if (channel.phone) {
      await this.store.deleteChannel(channel.c);
      deliver(sink, { type: "phone", env: channel.phone });
      return () => {};
    }
    return this.addWaiter(`pair:${channel.c}`, sink, channel.expiresAt - now);
  }

  // Pairings

  async register(input: unknown): Promise<void> {
    const body = parse(RegisterPush, input);
    const now = this.now();
    const expiresAt = body.expiresAt ?? null;
    if (expiresAt !== null && expiresAt <= now) {
      throw new RelayError(400, "bad_expiry");
    }
    const row: PairingRow = {
      rid: body.rid,
      pushToken: body.pushToken,
      tokenHash: body.tokenHash,
      created: now,
      lastUsed: now,
      selfPresent: body.selfPresent === true,
      expiresAt,
      phoneTokenHash: body.phoneTokenHash ?? null,
    };
    if (!(await this.store.insertPairing(row))) {
      throw new RelayError(409, "exists");
    }
  }

  async updatePush(input: unknown): Promise<void> {
    const body = parse(UpdatePush, input);
    await this.authenticate(body.rid, body.token);
    await this.store.updatePushToken(
      body.rid,
      body.pushToken,
      body.selfPresent,
    );
  }

  async removePairing(input: unknown): Promise<void> {
    const body = parse(RemovePairing, input);
    const pairing = await this.authenticate(body.rid, body.token);
    await this.store.deletePairing(body.rid);
    if (pairing.selfPresent) {
      await this.sendUnpaired(pairing.pushToken, body.rid);
    }
  }

  /** Sets when the pairing ends (null = never). Only the phone-only token may do this. */
  async setExpiry(input: unknown): Promise<void> {
    const body = parse(SetPairingExpiry, input);
    const pairing = await this.store.getPairing(body.rid);
    const matches = equalBytes(
      await sha256(body.phoneToken),
      storedHash(pairing?.phoneTokenHash ?? null),
    );
    if (!pairing?.phoneTokenHash || !matches) {
      throw new RelayError(401, "bad_token");
    }
    const now = this.now();
    if (pairing.expiresAt !== null && pairing.expiresAt <= now) {
      await this.store.deletePairing(body.rid);
      throw new RelayError(410, "pairing_ended");
    }
    if (body.expiresAt !== null && body.expiresAt <= now) {
      throw new RelayError(400, "bad_expiry");
    }
    await this.store.setPairingExpiry(body.rid, body.expiresAt);
  }

  /** The pairing's end time, for the browser to show. */
  async status(rid: string, token: string): Promise<PairingStatus> {
    parseCreds(rid, token);
    const pairing = await this.authenticate(rid, token);
    return { expiresAt: pairing.expiresAt };
  }

  // Requests

  async postRequest(input: unknown): Promise<void> {
    const body = parse(RequestPost, input);
    const pairing = await this.authenticate(body.rid, body.token);
    const now = this.now();
    if (
      !(await this.store.takeHit(body.rid, now, RATE_WINDOW_MS, RATE_LIMIT))
    ) {
      throw new RelayError(429, "rate_limited");
    }
    if (!(await this.store.markSeen(body.q, now + SEEN_TTL_MS, now))) {
      throw new RelayError(409, "replayed");
    }
    await this.store.putRequest({
      q: body.q,
      rid: body.rid,
      env: body.env,
      answer: null,
      expiresAt: now + REQUEST_TTL_MS,
    });
    await this.store.touchPairing(body.rid, now);
    this.waitUntil(
      this.sendPush(pairing.pushToken, body.q, body.rid, pairing.selfPresent),
    );
    if (pairing.selfPresent) {
      this.scheduleExpiry(body.q, REQUEST_TTL_MS);
    }
  }

  async getRequest(q: string, rid: string, token: string): Promise<Envelope> {
    parseId(q);
    parseCreds(rid, token);
    await this.authenticate(rid, token);
    const row = await this.store.getRequest(q);
    if (!row || row.rid !== rid || row.answer) {
      throw new RelayError(404, "not_found");
    }
    if (row.expiresAt <= this.now()) {
      throw new RelayError(404, "expired");
    }
    return row.env;
  }

  async postAnswer(input: unknown): Promise<void> {
    const body = parse(AnswerPost, input);
    await this.authenticate(body.rid, body.token);
    const now = this.now();
    await this.openRequest(body.q, body.rid, now);
    const stored = await this.store.setAnswer(
      body.q,
      body.env,
      now + ANSWER_GRACE_MS,
    );
    if (stored !== "ok") {
      throw new RelayError(409, "exists");
    }
    this.cancelExpiry(body.q);
    this.forgetProgress(body.q);
    await this.finish(body.q);
    const waiting = this.waiters.get(`ans:${body.q}`);
    if (waiting && waiting.size > 0) {
      await this.store.deleteRequest(body.q);
      this.flush(`ans:${body.q}`, { type: "answer", env: body.env });
    }
  }

  /**
   * Passes one progress message to the waiting browser. Nothing is stored and the
   * request stays as it was; with no one waiting the message is dropped.
   */
  async postProgress(input: unknown): Promise<void> {
    const body = parse(ProgressPost, input);
    await this.authenticate(body.rid, body.token);
    const now = this.now();
    const row = await this.openRequest(body.q, body.rid, now);
    // No await between the check and the set, so two posts cannot both pass.
    if (this.progressed.has(body.q)) {
      throw new RelayError(409, "exists");
    }
    const timer = setTimeout(() => {
      this.progressed.delete(body.q);
    }, row.expiresAt - now);
    if (typeof timer === "object" && "unref" in timer) {
      timer.unref();
    }
    this.progressed.set(body.q, timer);
    for (const { sink } of this.waiters.get(`ans:${body.q}`) ?? []) {
      try {
        sink.send({ type: "progress", env: body.env });
      } catch {
        // The connection is gone; nothing to do.
      }
    }
  }

  /**
   * The browser withdraws its own waiting request. Only the pairing that made it
   * can; an answered, expired or unknown request is left alone (and sends nothing).
   */
  async cancelRequest(input: unknown): Promise<void> {
    const body = parse(CancelRequest, input);
    await this.authenticate(body.rid, body.token);
    const row = await this.store.getRequest(body.q);
    if (
      !row ||
      row.rid !== body.rid ||
      row.answer ||
      row.expiresAt <= this.now()
    ) {
      return;
    }
    this.cancelExpiry(body.q);
    await this.finish(body.q);
    await this.store.deleteRequest(body.q);
    this.forgetProgress(body.q);
    this.flush(`ans:${body.q}`, { type: "error", error: "cancelled" });
  }

  async waitAnswer(
    q: string,
    rid: string,
    token: string,
    sink: WaitSink,
  ): Promise<() => void> {
    try {
      parseId(q);
      parseCreds(rid, token);
      await this.authenticate(rid, token);
    } catch (error) {
      deliver(sink, {
        type: "error",
        error: error instanceof RelayError ? error.code : "bad_request",
      });
      return () => {};
    }
    const row = await this.store.getRequest(q);
    const now = this.now();
    if (!row || row.rid !== rid) {
      deliver(sink, { type: "error", error: "not_found" });
      return () => {};
    }
    if (row.answer) {
      await this.store.deleteRequest(q);
      deliver(sink, { type: "answer", env: row.answer });
      return () => {};
    }
    if (row.expiresAt <= now) {
      deliver(sink, { type: "timeout" });
      return () => {};
    }
    return this.addWaiter(`ans:${q}`, sink, row.expiresAt - now);
  }

  // Housekeeping

  async sweep(): Promise<void> {
    const now = this.now();
    // Requests that expired while no timer was running (a restart) still get their done push.
    for (const { q, rid } of await this.store.claimExpiredDone(now)) {
      this.cancelExpiry(q);
      await this.sendDone(q, rid);
    }
    await this.store.sweep(now);
  }

  /** Closes every open wait. Call when the host shuts down. */
  close(): void {
    for (const timer of this.expiryTimers.values()) {
      clearTimeout(timer);
    }
    this.expiryTimers.clear();
    for (const timer of this.progressed.values()) {
      clearTimeout(timer);
    }
    this.progressed.clear();
    for (const set of this.waiters.values()) {
      for (const waiter of set) {
        clearTimeout(waiter.timer);
        deliver(waiter.sink, { type: "timeout" });
      }
    }
    this.waiters.clear();
  }

  // Internals

  private async liveChannel(c: string) {
    const channel = await this.store.getChannel(c);
    if (!channel) {
      throw new RelayError(404, "not_found");
    }
    if (channel.expiresAt <= this.now()) {
      throw new RelayError(404, "expired");
    }
    return channel;
  }

  /** The pairing's request that still awaits its answer, or the error the phone gets. */
  private async openRequest(
    q: string,
    rid: string,
    now: number,
  ): Promise<RequestRow> {
    const row = await this.store.getRequest(q);
    if (!row || row.rid !== rid) {
      if (!row && (await this.store.isSeen(q, now))) {
        throw new RelayError(410, "expired");
      }
      throw new RelayError(404, "not_found");
    }
    if (row.answer) {
      throw new RelayError(409, "exists");
    }
    if (row.expiresAt <= now) {
      throw new RelayError(410, "expired");
    }
    return row;
  }

  /** Checks SHA-256(token) against the stored hash in constant time. */
  private async authenticate(rid: string, token: string): Promise<PairingRow> {
    const pairing = await this.store.getPairing(rid);
    const matches = equalBytes(
      await sha256(token),
      storedHash(pairing?.tokenHash ?? null),
    );
    if (!pairing || !matches) {
      throw new RelayError(401, "bad_token");
    }
    if (pairing.expiresAt !== null && pairing.expiresAt <= this.now()) {
      await this.store.deletePairing(rid);
      throw new RelayError(410, "pairing_ended");
    }
    return pairing;
  }

  private addWaiter(key: string, sink: WaitSink, ms: number): () => void {
    const waiter: Waiter = {
      sink,
      timer: setTimeout(() => {
        this.remove(key, waiter);
        deliver(sink, { type: "timeout" });
      }, ms),
    };
    let set = this.waiters.get(key);
    if (!set) {
      set = new Set();
      this.waiters.set(key, set);
    }
    set.add(waiter);
    return () => {
      clearTimeout(waiter.timer);
      this.remove(key, waiter);
    };
  }

  private remove(key: string, waiter: Waiter): void {
    const set = this.waiters.get(key);
    set?.delete(waiter);
    if (set && set.size === 0) {
      this.waiters.delete(key);
    }
  }

  private flush(key: string, message: WaitMessage): void {
    const set = this.waiters.get(key);
    this.waiters.delete(key);
    for (const waiter of set ?? []) {
      clearTimeout(waiter.timer);
      deliver(waiter.sink, message);
    }
  }

  /** In-memory timer so the done push goes out at expiry, not at the next sweep. */
  private scheduleExpiry(q: string, ms: number): void {
    this.cancelExpiry(q);
    const timer = setTimeout(() => {
      this.expiryTimers.delete(q);
      this.finish(q).catch(() => {
        this.logger.log("warn", "done push failed", { reason: "store" });
      });
    }, ms);
    if (typeof timer === "object" && "unref" in timer) {
      timer.unref();
    }
    this.expiryTimers.set(q, timer);
  }

  private cancelExpiry(q: string): void {
    const timer = this.expiryTimers.get(q);
    if (timer !== undefined) {
      clearTimeout(timer);
      this.expiryTimers.delete(q);
    }
  }

  private forgetProgress(q: string): void {
    clearTimeout(this.progressed.get(q));
    this.progressed.delete(q);
  }

  /** Sends the done push once per request (the store hands the claim out once). */
  private async finish(q: string): Promise<void> {
    const rid = await this.store.claimDone(q);
    if (rid !== null) {
      await this.sendDone(q, rid);
    }
  }

  private async sendDone(q: string, rid: string): Promise<void> {
    const pairing = await this.store.getPairing(rid);
    if (!pairing?.selfPresent) {
      return;
    }
    try {
      await this.push.send({
        to: pairing.pushToken,
        data: { kind: "signin-done", q },
        priority: "high",
        _contentAvailable: true,
      });
    } catch (error) {
      this.logger.log("warn", "done push failed", {
        reason: error instanceof Error ? error.message.slice(0, 80) : "unknown",
      });
    }
  }

  private async sendUnpaired(pushToken: string, rid: string): Promise<void> {
    try {
      await this.push.send({
        to: pushToken,
        data: { kind: "unpaired", rid },
        priority: "high",
        _contentAvailable: true,
      });
    } catch (error) {
      this.logger.log("warn", "unpaired push failed", {
        reason: error instanceof Error ? error.message.slice(0, 80) : "unknown",
      });
    }
  }

  private async sendPush(
    pushToken: string,
    q: string,
    rid: string,
    selfPresent: boolean,
  ): Promise<void> {
    try {
      await this.push.send(
        selfPresent
          ? {
              to: pushToken,
              data: { kind: "signin", q, rid },
              priority: "high",
              _contentAvailable: true,
            }
          : {
              to: pushToken,
              title: "Browser request",
              body: "Open Zarkey to review it",
              data: { q, rid },
              priority: "high",
              channelId: "sign-in-requests",
              categoryId: "signinrequest",
            },
      );
    } catch (error) {
      this.logger.log("warn", "push failed", {
        reason: error instanceof Error ? error.message.slice(0, 80) : "unknown",
      });
    }
  }
}

function parse<T>(
  schema: {
    safeParse(input: unknown): { success: true; data: T } | { success: false };
  },
  input: unknown,
): T {
  const result = schema.safeParse(input);
  if (!result.success) {
    throw new RelayError(400, "bad_request");
  }
  return result.data;
}

function parseId(value: string): string {
  parse(B64Id, value);
  return value;
}

function parseCreds(rid: string, token: string): void {
  parse(B64Id, rid);
  parse(B64Token, token);
}
