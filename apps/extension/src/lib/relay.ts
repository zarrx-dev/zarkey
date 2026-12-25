import { PairingStatus } from "@zarkey/protocol";
import type { StoredPairing } from "./state.ts";

export class RelayHttpError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string) {
    super(`relay ${status} ${code}`);
    this.status = status;
    this.code = code;
  }
}

function join(base: string, path: string): string {
  return `${base.replace(/\/+$/, "")}${path}`;
}

async function failure(response: Response): Promise<RelayHttpError> {
  let code = "unknown";
  try {
    const json = (await response.json()) as { error?: unknown };
    if (typeof json.error === "string") {
      code = json.error;
    }
  } catch {
    // keep "unknown"
  }
  return new RelayHttpError(response.status, code);
}

const POST_TIMEOUT_MS = 10_000;

/** POSTs JSON to the relay. Gives up after a while or when `signal` aborts; throws RelayHttpError on any non-2xx answer. */
export async function postJson(
  base: string,
  path: string,
  body: unknown,
  signal?: AbortSignal,
): Promise<void> {
  const timeout = AbortSignal.timeout(POST_TIMEOUT_MS);
  const response = await fetch(join(base, path), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
  });
  if (!response.ok) {
    throw await failure(response);
  }
}

/** GETs JSON from the relay. Gives up after a few seconds; throws RelayHttpError on any non-2xx answer. */
export async function getJson(base: string, path: string): Promise<unknown> {
  const response = await fetch(join(base, path), {
    method: "GET",
    signal: AbortSignal.timeout(5000),
  });
  if (!response.ok) {
    throw await failure(response);
  }
  return response.json();
}

/** What the relay knows of a pairing: when it ends (epoch milliseconds, null = never). */
export async function fetchPairingStatus(
  pairing: StoredPairing,
): Promise<PairingStatus> {
  const rid = encodeURIComponent(pairing.record.rid);
  const token = encodeURIComponent(pairing.record.t);
  return PairingStatus.parse(
    await getJson(
      pairing.relayUrl,
      `/v1/pairings/status?rid=${rid}&token=${token}`,
    ),
  );
}

/** Sends DELETE with a JSON body. Gives up after a few seconds; throws on failure. */
export async function deleteJson(
  base: string,
  path: string,
  body: unknown,
): Promise<void> {
  const response = await fetch(join(base, path), {
    method: "DELETE",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(5000),
  });
  if (!response.ok) {
    throw new RelayHttpError(response.status, "unknown");
  }
}

export type WaitMessage =
  | { type: "phone"; env: unknown }
  | { type: "answer"; env: unknown }
  /** News about a request still waiting: the answer comes later on the same socket. */
  | { type: "progress"; env: unknown }
  | { type: "timeout" }
  | { type: "error"; error: string };

function parseWaitMessage(data: unknown): WaitMessage | null {
  if (typeof data !== "string") {
    return null;
  }
  try {
    const m = JSON.parse(data) as Record<string, unknown>;
    if (m.type === "phone" || m.type === "answer" || m.type === "progress") {
      return { type: m.type, env: m.env };
    }
    if (m.type === "timeout") {
      return { type: "timeout" };
    }
    if (m.type === "error") {
      return { type: "error", error: String(m.error) };
    }
  } catch {
    // not ours
  }
  return null;
}

export interface Wait {
  close(): void;
}

// The browser stops an idle service worker after 30 s, and a quiet WebSocket does not count as activity; an extension API call does.
const KEEP_ALIVE_MS = 20_000;

/**
 * Opens a relay WebSocket wait. `onMessage` gets each progress message and then
 * the first other valid message, which ends the wait. `onClose` fires if the
 * socket ends without one (and not through close()).
 */
export function openWait(
  base: string,
  path: string,
  onMessage: (message: WaitMessage) => void,
  onClose: () => void,
): Wait {
  const socket = new WebSocket(join(base, path).replace(/^http/, "ws"));
  let done = false;
  const keepAlive = setInterval(() => {
    chrome.runtime.getPlatformInfo().catch(() => {});
  }, KEEP_ALIVE_MS);
  const finish = () => {
    done = true;
    clearInterval(keepAlive);
  };
  socket.addEventListener("message", (event) => {
    const message = parseWaitMessage(event.data);
    if (message && !done) {
      if (message.type !== "progress") {
        finish();
      }
      onMessage(message);
    }
  });
  const ended = () => {
    if (!done) {
      finish();
      onClose();
    }
  };
  socket.addEventListener("close", ended);
  socket.addEventListener("error", ended);
  return {
    close: () => {
      finish();
      socket.close();
    },
  };
}
