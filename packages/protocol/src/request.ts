import { b64urlDecode, b64urlEncode } from "./base64url.ts";
import { buildAd, hkdf32, open, randomId, seal, utf8 } from "./crypto.ts";
import {
  type Answer,
  AnswerPlaintext,
  type AnswerPost,
  type ClientInfo,
  type Envelope,
  normalizeClient,
  type Progress,
  ProgressPlaintext,
  type ProgressPost,
  RequestPlaintext,
  type RequestPost,
} from "./schemas.ts";

export const REQUEST_MAX_AGE_MS = 60_000;

/** The fields of either pairing record that request and answer sealing need. */
export interface PairingKeys {
  pairKey: string;
  rid: string;
  t: string;
}

function adFor(
  label: "req" | "ans" | "prg",
  rid: string,
  q: string,
): Uint8Array {
  return buildAd(label, b64urlDecode(rid), b64urlDecode(q));
}

/** Extension side: seals a fill or save request. Returns the request id and the relay wire body. */
export function newRequest(
  pairing: PairingKeys,
  request: {
    origin: string;
    username?: string;
    client?: Partial<Record<keyof ClientInfo, string | undefined>>;
  } & (
    | { kind?: "login" | "code" | "signup"; password?: never }
    | { kind: "save"; password: string }
  ),
  now: number = Date.now(),
): { q: string; body: RequestPost } {
  const q = b64urlEncode(randomId(16));
  const plaintext: Record<string, unknown> = {
    origin: request.origin,
    time: now,
    kind: request.kind ?? "login",
  };
  if (request.username) {
    plaintext.username = request.username;
  }
  if (request.kind === "save") {
    plaintext.password = request.password;
  }
  const client = normalizeClient(request.client);
  if (client) {
    plaintext.client = client;
  }
  const env = seal(
    b64urlDecode(pairing.pairKey),
    plaintext,
    adFor("req", pairing.rid, q),
  );
  return { q, body: { rid: pairing.rid, token: pairing.t, q, env } };
}

/** Phone side: opens a request and rejects it if its time is more than 60 s from now. */
export function phoneOpenRequest(
  pairing: PairingKeys,
  q: string,
  env: Envelope,
  now: number = Date.now(),
): RequestPlaintext {
  const req = RequestPlaintext.parse(
    open(b64urlDecode(pairing.pairKey), env, adFor("req", pairing.rid, q)),
  );
  if (Math.abs(now - req.time) > REQUEST_MAX_AGE_MS) {
    throw new Error("request expired");
  }
  return req;
}

/** The two-digit number both screens show for a request, 10 to 99. */
export function matchNumber(pairKey: string, q: string): number {
  const bytes = hkdf32(
    b64urlDecode(pairKey),
    b64urlDecode(q),
    utf8("zarkey number v1"),
    4,
  );
  const n = new DataView(bytes.buffer, bytes.byteOffset, 4).getUint32(0, false);
  return 10 + (n % 90);
}

function randomBelow(limit: number): number {
  const max = 256 - (256 % limit);
  for (;;) {
    const b = randomId(1)[0];
    if (b < max) {
      return b % limit;
    }
  }
}

/** The correct number and two distinct decoys, in a random order. */
export function decoyNumbers(correct: number): number[] {
  const out = [correct];
  while (out.length < 3) {
    const n = 10 + randomBelow(90);
    if (!out.includes(n)) {
      out.push(n);
    }
  }
  const result: number[] = [];
  while (out.length > 0) {
    result.push(...out.splice(randomBelow(out.length), 1));
  }
  return result;
}

/** Phone side: seals the answer for a request. Returns the relay wire body. */
export function sealAnswer(
  pairing: PairingKeys,
  q: string,
  answer: Answer,
): AnswerPost {
  const env = seal(
    b64urlDecode(pairing.pairKey),
    AnswerPlaintext.parse(answer),
    adFor("ans", pairing.rid, q),
  );
  return { rid: pairing.rid, token: pairing.t, q, env };
}

/** Extension side: opens the answer for a request. */
export function extensionOpenAnswer(
  pairing: PairingKeys,
  q: string,
  env: Envelope,
): Answer {
  return AnswerPlaintext.parse(
    open(b64urlDecode(pairing.pairKey), env, adFor("ans", pairing.rid, q)),
  );
}

/** Phone side: seals a progress message for an open request. Returns the relay wire body. */
export function sealProgress(
  pairing: PairingKeys,
  q: string,
  progress: Progress,
): ProgressPost {
  const env = seal(
    b64urlDecode(pairing.pairKey),
    ProgressPlaintext.parse(progress),
    adFor("prg", pairing.rid, q),
  );
  return { rid: pairing.rid, token: pairing.t, q, env };
}

/** Extension side: opens a progress message for a request. */
export function extensionOpenProgress(
  pairing: PairingKeys,
  q: string,
  env: Envelope,
): Progress {
  return ProgressPlaintext.parse(
    open(b64urlDecode(pairing.pairKey), env, adFor("prg", pairing.rid, q)),
  );
}
