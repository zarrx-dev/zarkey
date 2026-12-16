import { b64urlDecode, b64urlEncode } from "./base64url.ts";
import {
  buildAd,
  concatBytes,
  generateKeyPair,
  hkdf32,
  open,
  randomId,
  seal,
  sha256Bytes,
  sharedSecret,
  utf8,
} from "./crypto.ts";
import {
  type ClientInfo,
  type Envelope,
  ExtensionPairingRecord,
  ExtensionPairingState,
  HelloPlaintext,
  normalizeClient,
  PairingOffer,
  PhonePairingRecord,
  PhonePlaintext,
  type RegisterPush,
} from "./schemas.ts";

const QR_PREFIX = "zarkey-pair:";
const CROCKFORD = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

function setupKey(s: string, c: string): Uint8Array {
  return hkdf32(b64urlDecode(s), b64urlDecode(c), utf8("zarkey pair setup v1"));
}

function pairKey(
  ownSk: Uint8Array,
  peerPk: Uint8Array,
  s: string,
  ePk: Uint8Array,
  pPk: Uint8Array,
): Uint8Array {
  return hkdf32(
    sharedSecret(ownSk, peerPk),
    b64urlDecode(s),
    concatBytes(utf8("zarkey pair v1"), ePk, pPk),
  );
}

/** Why a relay address was refused. */
export type RelayUrlProblem = "invalid" | "scheme" | "port";

export class RelayUrlError extends Error {
  readonly problem: RelayUrlProblem;

  constructor(problem: RelayUrlProblem) {
    super(
      problem === "scheme"
        ? "relay must use https"
        : problem === "port"
          ? "invalid relay port"
          : "invalid relay url",
    );
    this.name = "RelayUrlError";
    this.problem = problem;
  }
}

/**
 * Checks a relay address and returns it without trailing slashes.
 * https only; plain http only for localhost and 127.0.0.1. A port, when present, is 1 to 65535.
 */
export function checkRelayUrl(url: string): string {
  const m = /^(https?):\/\/([^/?#:@\s]+)(:\d{1,5})?(\/[^?#\s]*)?$/.exec(url);
  if (!m) {
    throw new RelayUrlError("invalid");
  }
  const [, scheme, host, port] = m;
  if (port) {
    const n = Number(port.slice(1));
    if (n < 1 || n > 65535) {
      throw new RelayUrlError("port");
    }
  }
  const local = host === "localhost" || host === "127.0.0.1";
  if (scheme === "http" && !local) {
    throw new RelayUrlError("scheme");
  }
  return url.replace(/\/+$/, "");
}

/** Builds the pairing QR string. */
export function formatPairingQr(offer: PairingOffer): string {
  const o = PairingOffer.parse(offer);
  const relay = checkRelayUrl(o.relayUrl);
  return `${QR_PREFIX}1?r=${encodeURIComponent(relay)}&c=${o.c}&k=${o.ePk}&s=${o.s}`;
}

/** Strictly parses a pairing QR string. Throws on anything unexpected. */
export function parsePairingQr(qr: string): PairingOffer {
  if (!qr.startsWith(QR_PREFIX)) {
    throw new Error("not a pairing code");
  }
  const rest = qr.slice(QR_PREFIX.length);
  const q = rest.indexOf("?");
  if (q < 0 || rest.slice(0, q) !== "1") {
    throw new Error("unsupported pairing version");
  }
  const fields: Record<string, string> = {};
  for (const part of rest.slice(q + 1).split("&")) {
    const eq = part.indexOf("=");
    if (eq <= 0) {
      throw new Error("malformed pairing code");
    }
    const key = part.slice(0, eq);
    if (!["r", "c", "k", "s"].includes(key) || key in fields) {
      throw new Error("malformed pairing code");
    }
    fields[key] = decodeURIComponent(part.slice(eq + 1));
  }
  if (Object.keys(fields).length !== 4) {
    throw new Error("malformed pairing code");
  }
  const offer = PairingOffer.parse({
    relayUrl: fields.r,
    c: fields.c,
    ePk: fields.k,
    s: fields.s,
  });
  return { ...offer, relayUrl: checkRelayUrl(offer.relayUrl) };
}

/** Six Crockford base32 characters from 30 bits of the pairing secret, shown as "XXX XXX". */
export function pairingCode(s: string): string {
  const bytes = hkdf32(
    b64urlDecode(s),
    new Uint8Array(0),
    utf8("zarkey pair code v1"),
    4,
  );
  const n = new DataView(bytes.buffer, bytes.byteOffset, 4).getUint32(0, false);
  const bits = n >>> 2;
  let out = "";
  for (let i = 5; i >= 0; i--) {
    out += CROCKFORD[(bits >>> (i * 5)) & 31];
  }
  return `${out.slice(0, 3)} ${out.slice(3)}`;
}

/** Extension side, step 1: key pair, secret, channel, QR and sealed hello. */
export function createPairingOffer(args: {
  relayUrl: string;
  browserName: string;
  client?: Partial<Record<keyof ClientInfo, string | undefined>>;
}): {
  qr: string;
  hello: Envelope;
  code: string;
  state: ExtensionPairingState;
} {
  const kp = generateKeyPair();
  const s = b64urlEncode(randomId(32));
  const c = b64urlEncode(randomId(16));
  const offer: PairingOffer = {
    relayUrl: checkRelayUrl(args.relayUrl),
    c,
    ePk: b64urlEncode(kp.publicKey),
    s,
  };
  const qr = formatPairingQr(offer);
  const client = normalizeClient(args.client);
  const hello = seal(
    setupKey(s, c),
    client
      ? { browserName: args.browserName, client }
      : { browserName: args.browserName },
    buildAd("hello"),
  );
  return {
    qr,
    hello,
    code: pairingCode(s),
    state: {
      relayUrl: offer.relayUrl,
      c,
      s,
      eSk: b64urlEncode(kp.secretKey),
      ePk: offer.ePk,
      browserName: args.browserName,
    },
  };
}

/** Phone side, step 1: parse the QR and open the hello. Returns what to show the user. */
export function phoneOpenOffer(
  qr: string,
  sealedHello: Envelope,
): {
  offer: PairingOffer;
  browserName: string;
  client?: ClientInfo;
  code: string;
} {
  const offer = parsePairingQr(qr);
  const hello = HelloPlaintext.parse(
    open(setupKey(offer.s, offer.c), sealedHello, buildAd("hello")),
  );
  return {
    offer,
    browserName: hello.browserName,
    ...(hello.client ? { client: hello.client } : {}),
    code: pairingCode(offer.s),
  };
}

/** Phone side, step 2: after the user confirms. `expiresAt` is the end time in ms, or null for never. */
export function phoneAcceptPairing(
  opened: { offer: PairingOffer; browserName: string; client?: ClientInfo },
  deviceName: string,
  pushToken: string,
  expiresAt: number | null,
): {
  phoneMessage: Envelope;
  registration: RegisterPush;
  record: PhonePairingRecord;
} {
  const { offer, browserName, client } = opened;
  const kp = generateKeyPair();
  const rid = b64urlEncode(randomId(16));
  const t = randomId(32);
  const tText = b64urlEncode(t);
  // pt never leaves the phone: it is not sealed into the phone message.
  const pt = randomId(32);
  const ptText = b64urlEncode(pt);
  const pPk = b64urlEncode(kp.publicKey);
  const phoneMessage = seal(
    setupKey(offer.s, offer.c),
    { pk: pPk, deviceName, rid, t: tText },
    buildAd("phone"),
  );
  const ePk = b64urlDecode(offer.ePk);
  const key = pairKey(kp.secretKey, ePk, offer.s, ePk, kp.publicKey);
  return {
    phoneMessage,
    registration: {
      rid,
      tokenHash: b64urlEncode(sha256Bytes(t)),
      pushToken,
      phoneTokenHash: b64urlEncode(sha256Bytes(pt)),
      expiresAt,
    },
    record: PhonePairingRecord.parse({
      pairKey: b64urlEncode(key),
      rid,
      t: tText,
      ePk: offer.ePk,
      browserName,
      client,
      pt: ptText,
    }),
  };
}

/** Extension side, step 2: open the phone's message and derive the pair record. */
export function extensionCompletePairing(
  stateInput: ExtensionPairingState,
  sealedPhoneMessage: Envelope,
): ExtensionPairingRecord {
  const state = ExtensionPairingState.parse(stateInput);
  const msg = PhonePlaintext.parse(
    open(setupKey(state.s, state.c), sealedPhoneMessage, buildAd("phone")),
  );
  const ePk = b64urlDecode(state.ePk);
  const pPk = b64urlDecode(msg.pk);
  const key = pairKey(b64urlDecode(state.eSk), pPk, state.s, ePk, pPk);
  return ExtensionPairingRecord.parse({
    pairKey: b64urlEncode(key),
    rid: msg.rid,
    t: msg.t,
    pPk: msg.pk,
    deviceName: msg.deviceName,
  });
}
