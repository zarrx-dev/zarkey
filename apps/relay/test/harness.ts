import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createPairingOffer,
  type Envelope,
  type ExtensionPairingRecord,
  extensionCompletePairing,
  type PhonePairingRecord,
  phoneAcceptPairing,
  phoneOpenOffer,
  type RegisterPush,
} from "@zarkey/protocol";
import type { PushMessage, PushSender } from "../src/core/types.ts";
import { createLogger } from "../src/node/logger.ts";
import { type RunningRelay, startRelay } from "../src/node/server.ts";

export class FakePush implements PushSender {
  readonly sent: PushMessage[] = [];
  async send(message: PushMessage): Promise<void> {
    this.sent.push(message);
  }
}

export interface Harness {
  base: string;
  push: FakePush;
  logs: string[];
  clock: { t: number };
  running: RunningRelay;
  stop(): Promise<void>;
}

export async function startHarness(): Promise<Harness> {
  const dir = mkdtempSync(join(tmpdir(), "zarkey-relay-"));
  const push = new FakePush();
  const logs: string[] = [];
  const clock = { t: Date.now() };
  const running = await startRelay({
    config: {
      port: 0,
      dbPath: join(dir, "relay.db"),
      expoAccessToken: undefined,
      logLevel: "debug",
    },
    push,
    logger: createLogger("debug", (line) => logs.push(line)),
    now: () => clock.t,
  });
  return {
    base: `http://127.0.0.1:${running.port}`,
    push,
    logs,
    clock,
    running,
    stop: async () => {
      await running.close();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

export async function call(
  h: Harness,
  method: string,
  path: string,
  body?: unknown,
): Promise<{ status: number; json: Record<string, unknown> }> {
  const response = await fetch(`${h.base}${path}`, {
    method,
    headers: body === undefined ? {} : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = (await response.json()) as Record<string, unknown>;
  return { status: response.status, json };
}

export interface WaitResult {
  messages: Record<string, unknown>[];
  closed: Promise<void>;
  /** Resolves with the first message. */
  first: Promise<Record<string, unknown>>;
  socket: WebSocket;
}

/** Opens a wait socket and collects its messages. */
export function openWait(h: Harness, path: string): WaitResult {
  const socket = new WebSocket(`${h.base.replace("http", "ws")}${path}`);
  const messages: Record<string, unknown>[] = [];
  let resolveFirst: (m: Record<string, unknown>) => void = () => {};
  const first = new Promise<Record<string, unknown>>((resolve) => {
    resolveFirst = resolve;
  });
  const closed = new Promise<void>((resolve) => {
    socket.addEventListener("close", () => resolve());
    socket.addEventListener("error", () => resolve());
  });
  socket.addEventListener("message", (event) => {
    const message = JSON.parse(String(event.data)) as Record<string, unknown>;
    messages.push(message);
    resolveFirst(message);
  });
  return { messages, closed, first, socket };
}

export interface PairedPair {
  ext: ExtensionPairingRecord;
  phone: PhonePairingRecord;
  registration: RegisterPush;
  pushToken: string;
}

export interface PairOptions {
  /** When the pairing ends, chosen on the phone. Null or absent means never. */
  expiresAt?: number | null;
  /** Registers the way a phone paired before end times did: no expiry and no phone token hash. */
  legacy?: boolean;
}

/** Runs the whole pairing over HTTP and WebSocket and returns both records. */
export async function pairOverRelay(
  h: Harness,
  pushToken = "ExponentPushToken[test-token-1]",
  selfPresent?: boolean,
  options: PairOptions = {},
): Promise<PairedPair> {
  const offer = createPairingOffer({
    relayUrl: h.base,
    browserName: "Brave",
  });
  const hello = await call(h, "POST", "/v1/pair/hello", {
    c: offer.state.c,
    env: offer.hello,
  });
  if (hello.status !== 201) {
    throw new Error(`hello failed ${hello.status}`);
  }
  const wait = openWait(h, `/v1/pair/${offer.state.c}/wait`);

  const fetched = await call(h, "GET", `/v1/pair/${offer.state.c}/hello`);
  const opened = phoneOpenOffer(offer.qr, fetched.json.env as Envelope);
  const accepted = phoneAcceptPairing(
    opened,
    "Pixel",
    pushToken,
    options.expiresAt ?? null,
  );
  const sent = await call(h, "POST", "/v1/pair/phone", {
    c: offer.state.c,
    env: accepted.phoneMessage,
  });
  if (sent.status !== 201) {
    throw new Error(`phone message failed ${sent.status}`);
  }
  const full = accepted.registration;
  const registration: RegisterPush = options.legacy
    ? { rid: full.rid, tokenHash: full.tokenHash, pushToken: full.pushToken }
    : full;
  const registered = await call(
    h,
    "POST",
    "/v1/pairings",
    selfPresent === undefined ? registration : { ...registration, selfPresent },
  );
  if (registered.status !== 201) {
    throw new Error(`register failed ${registered.status}`);
  }
  const message = await wait.first;
  await wait.closed;
  const ext = extensionCompletePairing(offer.state, message.env as Envelope);
  return {
    ext,
    phone: accepted.record,
    registration,
    pushToken,
  };
}
