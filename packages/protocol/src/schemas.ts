import { z } from "zod";
import { isB64urlOfLength } from "./base64url.ts";

const b64 = (bytes: number) =>
  z.string().refine((s) => isB64urlOfLength(s, bytes), {
    message: `expected base64url of ${bytes} bytes`,
  });

export const ID_BYTES = 16;
export const TOKEN_BYTES = 32;
export const KEY_BYTES = 32;

export const B64Id = b64(ID_BYTES);
export const B64Token = b64(TOKEN_BYTES);
export const B64Key = b64(KEY_BYTES);

export const EnvelopeSchema = z.object({
  v: z.literal(1),
  n: b64(24),
  c: z.string().min(16).max(16384),
});
export type Envelope = z.infer<typeof EnvelopeSchema>;

const Name = z.string().min(1).max(100);

const CLIENT_FIELD_MAX = 40;

/** One short client value. A bad value reads as absent, so it never fails a message. */
const ClientField = z
  .string()
  .trim()
  .min(1)
  .max(CLIENT_FIELD_MAX)
  .optional()
  .catch(undefined);

/**
 * What the browser says about itself. Optional everywhere: old senders omit it,
 * and anything malformed or unknown in it is dropped instead of failing the message.
 */
export const ClientInfo = z.object({
  browser: ClientField,
  browserVersion: ClientField,
  extensionVersion: ClientField,
});
export type ClientInfo = z.infer<typeof ClientInfo>;

const OptionalClient = ClientInfo.optional().catch(undefined);

/** Trims each value, cuts it to 40 characters and drops the empty ones. Undefined when nothing is left. */
export function normalizeClient(
  input: Partial<Record<keyof ClientInfo, string | undefined>> | undefined,
): ClientInfo | undefined {
  if (!input) {
    return undefined;
  }
  const out: Record<string, string> = {};
  for (const key of [
    "browser",
    "browserVersion",
    "extensionVersion",
  ] as const) {
    const value = input[key]?.trim().slice(0, CLIENT_FIELD_MAX).trim();
    if (value) {
      out[key] = value;
    }
  }
  return Object.keys(out).length > 0 ? (out as ClientInfo) : undefined;
}

export const HelloPlaintext = z.object({
  browserName: Name,
  client: OptionalClient,
});
export const PhonePlaintext = z.object({
  pk: B64Key,
  deviceName: Name,
  rid: B64Id,
  t: B64Token,
});

export const RequestPlaintext = z
  .object({
    origin: z.string().min(1).max(2048),
    time: z.number().int().nonnegative(),
    kind: z.enum(["login", "code", "signup", "save"]).default("login"),
    username: z.string().max(256).optional(),
    /** The password to save. Only a save request carries one. */
    // One line only: the phone writes it as line 1 of a text entry, so a break would add hidden lines.
    password: z
      .string()
      .min(1)
      .max(1024)
      .regex(/^[^\r\n]*$/)
      .optional(),
    client: OptionalClient,
  })
  .refine((r) => (r.kind === "save") === (r.password !== undefined), {
    message: "a password belongs to a save request and only to it",
    path: ["password"],
  });
export type RequestKind = RequestPlaintext["kind"];
export type RequestPlaintext = z.infer<typeof RequestPlaintext>;

export const AnswerPlaintext = z.discriminatedUnion("status", [
  z.object({
    status: z.literal("approved"),
    username: z.string().max(1024),
    password: z.string().max(4096),
  }),
  z.object({
    status: z.literal("code"),
    code: z.string().regex(/^[0-9A-Za-z]{4,10}$/),
  }),
  z.object({
    status: z.literal("created"),
    username: z.string().min(1).max(256),
    password: z.string().min(1).max(4096),
  }),
  z.object({ status: z.literal("saved") }),
  z.object({ status: z.literal("denied") }),
]);
export type Answer = z.infer<typeof AnswerPlaintext>;

/** News about a request that is still open. For display only: it approves nothing. */
export const ProgressPlaintext = z.object({ status: z.literal("matched") });
export type Progress = z.infer<typeof ProgressPlaintext>;

export const PairingHelloPost = z.object({ c: B64Id, env: EnvelopeSchema });
export const PairingPhonePost = z.object({ c: B64Id, env: EnvelopeSchema });
/** When a pairing ends, in ms since epoch. Null means never. */
const ExpiresAt = z.number().int().positive().nullable();

export const RegisterPush = z.object({
  rid: B64Id,
  tokenHash: b64(32),
  pushToken: z.string().min(1).max(512),
  /** The app can show the sign-in notification itself, so the relay sends data-only pushes. */
  selfPresent: z.boolean().optional().catch(undefined),
  /** SHA-256 of the phone-only token pt, which is the only way to change the end time. */
  phoneTokenHash: b64(32).optional(),
  /** Absent means never, so phones paired before end times still register. */
  expiresAt: ExpiresAt.optional(),
});
export const SetPairingExpiry = z.object({
  rid: B64Id,
  phoneToken: B64Token,
  expiresAt: ExpiresAt,
});
export const PairingStatus = z.object({ expiresAt: z.number().nullable() });
export const UpdatePush = z.object({
  rid: B64Id,
  token: B64Token,
  pushToken: z.string().min(1).max(512),
  selfPresent: z.boolean().optional().catch(undefined),
});
export const RemovePairing = z.object({ rid: B64Id, token: B64Token });
export const RequestPost = z.object({
  rid: B64Id,
  token: B64Token,
  q: B64Id,
  env: EnvelopeSchema,
});
export const CancelRequest = z.object({
  rid: B64Id,
  token: B64Token,
  q: B64Id,
});
export const AnswerPost = z.object({
  rid: B64Id,
  token: B64Token,
  q: B64Id,
  env: EnvelopeSchema,
});
export const ProgressPost = z.object({
  rid: B64Id,
  token: B64Token,
  q: B64Id,
  env: EnvelopeSchema,
});

export type PairingHelloPost = z.infer<typeof PairingHelloPost>;
export type PairingPhonePost = z.infer<typeof PairingPhonePost>;
export type RegisterPush = z.infer<typeof RegisterPush>;
export type UpdatePush = z.infer<typeof UpdatePush>;
export type RemovePairing = z.infer<typeof RemovePairing>;
export type SetPairingExpiry = z.infer<typeof SetPairingExpiry>;
export type PairingStatus = z.infer<typeof PairingStatus>;
export type RequestPost = z.infer<typeof RequestPost>;
export type CancelRequest = z.infer<typeof CancelRequest>;
export type AnswerPost = z.infer<typeof AnswerPost>;
export type ProgressPost = z.infer<typeof ProgressPost>;

export const PhonePairingRecord = z.object({
  pairKey: B64Key,
  rid: B64Id,
  t: B64Token,
  ePk: B64Key,
  browserName: Name,
  client: OptionalClient,
  /** Phone-only token that changes the end time. Pairings saved before end times have none. */
  pt: B64Token.optional(),
});
export type PhonePairingRecord = z.infer<typeof PhonePairingRecord>;

export const ExtensionPairingRecord = z.object({
  pairKey: B64Key,
  rid: B64Id,
  t: B64Token,
  pPk: B64Key,
  deviceName: Name,
});
export type ExtensionPairingRecord = z.infer<typeof ExtensionPairingRecord>;

export const ExtensionPairingState = z.object({
  relayUrl: z.string(),
  c: B64Id,
  s: B64Token,
  eSk: B64Key,
  ePk: B64Key,
  browserName: Name,
});
export type ExtensionPairingState = z.infer<typeof ExtensionPairingState>;

export const PairingOffer = z.object({
  relayUrl: z.string(),
  c: B64Id,
  ePk: B64Key,
  s: B64Token,
});
export type PairingOffer = z.infer<typeof PairingOffer>;

/** The relay API version this build speaks. Raised only for a breaking change. */
export const RELAY_PROTOCOL = 1;

/** The oldest client protocol this relay build still accepts. */
export const RELAY_MIN_PROTOCOL = 1;

/** What a relay answers on GET /v1/info. */
export const RelayInfo = z
  .object({
    service: z.literal("zarkey-relay"),
    protocol: z.number().int().positive(),
    minProtocol: z.number().int().positive(),
    version: z.string(),
  })
  .refine((info) => info.minProtocol <= info.protocol);
export type RelayInfo = z.infer<typeof RelayInfo>;

/** Whether a client speaking `client` can use a relay that answered with `info`. */
export function relayCompatibility(
  info: RelayInfo,
  client: number = RELAY_PROTOCOL,
): "ok" | "client-too-old" | "relay-too-old" {
  if (client < info.minProtocol) return "client-too-old";
  if (client > info.protocol) return "relay-too-old";
  return "ok";
}
