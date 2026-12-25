import {
  type AnswerPost,
  type Envelope,
  EnvelopeSchema,
  type PairingPhonePost,
  type ProgressPost,
  type RegisterPush,
  type RemovePairing,
  type SetPairingExpiry,
  type UpdatePush,
} from "@zarkey/protocol";

const TIMEOUT_MS = 10_000;

const MESSAGES: Record<string, string> = {
  not_found: "This code is no longer valid",
  expired: "This code has expired",
  exists: "This code was already used",
  bad_token: "The relay did not accept this pairing",
  rate_limited: "Too many tries, wait a moment",
  bad_request: "The relay did not understand the request",
  too_large: "The request was too large",
  internal: "The relay had a problem, try again",
  unreachable: "Could not reach the relay",
  timeout: "The relay did not answer in time",
  unexpected: "The relay sent an unexpected answer",
  bad_expiry: "That end time is not valid",
  pairing_ended: "This pairing has ended",
};

/** A failed relay call. `code` is the relay's JSON error code or one of ours. */
export class RelayRequestError extends Error {
  readonly code: string;
  readonly status: number;

  constructor(code: string, status = 0) {
    super(MESSAGES[code] ?? `The relay refused the request (${code})`);
    this.name = "RelayRequestError";
    this.code = code;
    this.status = status;
  }
}

async function call(
  relayUrl: string,
  method: "GET" | "POST" | "DELETE",
  path: string,
  body?: unknown,
): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  let response: Response;
  try {
    response = await fetch(`${relayUrl.replace(/\/+$/, "")}${path}`, {
      method,
      headers:
        body === undefined ? undefined : { "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: controller.signal,
    });
  } catch {
    throw new RelayRequestError(
      controller.signal.aborted ? "timeout" : "unreachable",
    );
  } finally {
    clearTimeout(timer);
  }
  let json: unknown = null;
  try {
    json = await response.json();
  } catch {
    // An answer without JSON is handled below by its status.
  }
  if (!response.ok) {
    const code =
      typeof json === "object" &&
      json !== null &&
      "error" in json &&
      typeof json.error === "string"
        ? json.error
        : "unexpected";
    throw new RelayRequestError(code, response.status);
  }
  return json;
}

/** The sealed hello the browser left in a pairing channel. */
export async function fetchHello(
  relayUrl: string,
  channel: string,
): Promise<Envelope> {
  const json = await call(
    relayUrl,
    "GET",
    `/v1/pair/${encodeURIComponent(channel)}/hello`,
  );
  const parsed = EnvelopeSchema.safeParse(
    typeof json === "object" && json !== null && "env" in json
      ? json.env
      : undefined,
  );
  if (!parsed.success) throw new RelayRequestError("unexpected");
  return parsed.data;
}

/** Leaves the phone's sealed message in the pairing channel for the browser. */
export async function postPhoneMessage(
  relayUrl: string,
  post: PairingPhonePost,
): Promise<void> {
  await call(relayUrl, "POST", "/v1/pair/phone", post);
}

/** Registers a pairing's push token. */
export async function registerPush(
  relayUrl: string,
  body: RegisterPush,
): Promise<void> {
  await call(relayUrl, "POST", "/v1/pairings", body);
}

/** Replaces the push token of a registered pairing. */
export async function updatePush(
  relayUrl: string,
  body: UpdatePush,
): Promise<void> {
  await call(relayUrl, "POST", "/v1/pairings/push", body);
}

/** Changes when a registered pairing ends; needs the phone-only token. */
export async function setPairingExpiry(
  relayUrl: string,
  body: SetPairingExpiry,
): Promise<void> {
  await call(relayUrl, "POST", "/v1/pairings/expiry", body);
}

/** The sealed fill request, as the browser left it. */
export async function fetchRequest(
  relayUrl: string,
  q: string,
  rid: string,
  token: string,
): Promise<Envelope> {
  const query = `rid=${encodeURIComponent(rid)}&token=${encodeURIComponent(token)}`;
  const json = await call(
    relayUrl,
    "GET",
    `/v1/requests/${encodeURIComponent(q)}?${query}`,
  );
  const parsed = EnvelopeSchema.safeParse(
    typeof json === "object" && json !== null && "env" in json
      ? json.env
      : undefined,
  );
  if (!parsed.success) throw new RelayRequestError("unexpected");
  return parsed.data;
}

/** Posts the sealed answer to a request. */
export async function postAnswer(
  relayUrl: string,
  body: AnswerPost,
): Promise<void> {
  await call(relayUrl, "POST", "/v1/answers", body);
}

/** Posts sealed news about a request that is still open. */
export async function postProgress(
  relayUrl: string,
  body: ProgressPost,
): Promise<void> {
  await call(relayUrl, "POST", "/v1/progress", body);
}

/** Tells the relay to forget a pairing. */
export async function removePairing(
  relayUrl: string,
  pairing: RemovePairing,
): Promise<void> {
  await call(relayUrl, "DELETE", "/v1/pairings", pairing);
}
