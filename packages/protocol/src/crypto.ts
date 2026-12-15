import { xchacha20poly1305 } from "@noble/ciphers/chacha.js";
import { x25519 } from "@noble/curves/ed25519.js";
import { hkdf } from "@noble/hashes/hkdf.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { randomBytes } from "@noble/hashes/utils.js";
import { b64urlDecode, b64urlEncode } from "./base64url.ts";
import { type Envelope, EnvelopeSchema } from "./schemas.ts";

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export function utf8(text: string): Uint8Array {
  return encoder.encode(text);
}

export function concatBytes(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

export function randomId(length: number): Uint8Array {
  return randomBytes(length);
}

export function sha256Bytes(data: Uint8Array): Uint8Array {
  return sha256(data);
}

export function hkdf32(
  ikm: Uint8Array,
  salt: Uint8Array,
  info: Uint8Array,
  length = 32,
): Uint8Array {
  return hkdf(sha256, ikm, salt, info, length);
}

export interface KeyPair {
  secretKey: Uint8Array;
  publicKey: Uint8Array;
}

export function generateKeyPair(): KeyPair {
  const { secretKey, publicKey } = x25519.keygen();
  return { secretKey, publicKey };
}

export function sharedSecret(
  secretKey: Uint8Array,
  peerPublicKey: Uint8Array,
): Uint8Array {
  return x25519.getSharedSecret(secretKey, peerPublicKey);
}

/** Builds associated data from a label and length-prefixed parts, so contexts cannot be confused. */
export function buildAd(label: string, ...parts: Uint8Array[]): Uint8Array {
  const chunks: Uint8Array[] = [];
  for (const part of [utf8(label), ...parts]) {
    const len = new Uint8Array(4);
    new DataView(len.buffer).setUint32(0, part.length, false);
    chunks.push(len, part);
  }
  return concatBytes(...chunks);
}

/** Encrypts a JSON value with XChaCha20-Poly1305 under a random 24-byte nonce. */
export function seal(
  key: Uint8Array,
  plaintextJson: unknown,
  ad: Uint8Array,
): Envelope {
  const nonce = randomBytes(24);
  const data = utf8(JSON.stringify(plaintextJson));
  const ct = xchacha20poly1305(key, nonce, ad).encrypt(data);
  return { v: 1, n: b64urlEncode(nonce), c: b64urlEncode(ct) };
}

/** Decrypts an envelope and parses its JSON. Throws if the key, the AD or the bytes are wrong. */
export function open(
  key: Uint8Array,
  envelope: Envelope,
  ad: Uint8Array,
): unknown {
  const env = EnvelopeSchema.parse(envelope);
  const data = xchacha20poly1305(key, b64urlDecode(env.n), ad).decrypt(
    b64urlDecode(env.c),
  );
  return JSON.parse(decoder.decode(data));
}
