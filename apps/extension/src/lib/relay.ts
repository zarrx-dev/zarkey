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

/** POSTs JSON to the relay. Throws RelayHttpError on any non-2xx answer. */
export async function postJson(
  base: string,
  path: string,
  body: unknown,
): Promise<void> {
  const response = await fetch(join(base, path), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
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
  | { type: "timeout" }
  | { type: "error"; error: string };

function parseWaitMessage(data: unknown): WaitMessage | null {
  if (typeof data !== "string") {
    return null;
  }
  try {
    const m = JSON.parse(data) as Record<string, unknown>;
    if (m.type === "phone" || m.type === "answer") {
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

/**
 * Opens a relay WebSocket wait. `onMessage` gets the first valid message,
 * `onClose` fires if the socket ends without one (and not through close()).
 */
export function openWait(
  base: string,
  path: string,
  onMessage: (message: WaitMessage) => void,
  onClose: () => void,
): Wait {
  const socket = new WebSocket(join(base, path).replace(/^http/, "ws"));
  let done = false;
  socket.addEventListener("message", (event) => {
    const message = parseWaitMessage(event.data);
    if (message && !done) {
      done = true;
      onMessage(message);
    }
  });
  const ended = () => {
    if (!done) {
      done = true;
      onClose();
    }
  };
  socket.addEventListener("close", ended);
  socket.addEventListener("error", ended);
  return {
    close: () => {
      done = true;
      socket.close();
    },
  };
}
