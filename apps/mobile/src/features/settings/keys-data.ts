import {
  describeRecipients,
  keyMatchesRecipient,
  publicKeyFingerprint,
} from "@zarkey/native";
import { File } from "expo-file-system";
import { listOtherKeys, type OtherKey } from "../../lib/other-keys";
import { appPaths } from "../../lib/paths";
import { shortKeyId } from "./format";

export type PhoneKey = {
  fingerprint: string;
  publicKey: string;
  /** Milliseconds since the epoch, when the file system knows it. */
  createdAt?: number;
};

export type Recipient = {
  /** The line as written in .gpg-id. */
  id: string;
  shortId: string;
  /** Full fingerprint when the public key is in .public-keys. */
  fingerprint?: string;
  userId?: string;
  isMe: boolean;
  /** True when the key is one imported onto this phone besides its own. */
  onThisPhone: boolean;
};

export type KeysInfo = {
  phone: PhoneKey | null;
  others: OtherKey[];
  recipients: Recipient[];
};

function fileOf(path: string): File {
  return new File(`file://${path}`);
}

export function readPhoneKey(): PhoneKey | null {
  try {
    const file = fileOf(appPaths.phonePublicKey);
    if (!file.exists) return null;
    const publicKey = file.textSync();
    return {
      fingerprint: publicKeyFingerprint(publicKey),
      publicKey,
      createdAt: file.creationTime ?? file.modificationTime ?? undefined,
    };
  } catch {
    return null;
  }
}

/** The recipients in the store's root .gpg-id, matched to keys for names. */
export function readRecipients(
  phone: PhoneKey | null,
  others: OtherKey[] = [],
): Recipient[] {
  try {
    return describeRecipients(appPaths.store, phone?.publicKey).map((info) => {
      const isMe = phone
        ? keyMatchesRecipient(phone.publicKey, info.spec)
        : false;
      return {
        id: info.spec,
        shortId: info.fingerprint ? shortKeyId(info.fingerprint) : info.spec,
        fingerprint: info.fingerprint,
        userId: info.userId,
        isMe,
        onThisPhone:
          !isMe &&
          others.some((key) => keyMatchesRecipient(key.publicKey, info.spec)),
      };
    });
  } catch {
    return [];
  }
}

export function loadKeysInfo(): KeysInfo {
  const phone = readPhoneKey();
  const others = listOtherKeys();
  return { phone, others, recipients: readRecipients(phone, others) };
}

/** Summary for the Settings list: "This phone and 1 other". */
export function keysSummary(info: KeysInfo): string {
  const others = info.recipients.filter((r) => !r.isMe).length;
  const me =
    info.recipients.some((r) => r.isMe) || info.recipients.length === 0;
  if (me) {
    return others === 0
      ? "This phone"
      : `This phone and ${others} other${others === 1 ? "" : "s"}`;
  }
  const count = info.recipients.length;
  return `${count} recipient${count === 1 ? "" : "s"}`;
}
