/** The recipient check against the store on this phone. */
import { File } from "expo-file-system";
import { appPaths } from "./paths";
import {
  type ReadGpgId,
  recipientCheck,
  type SameRecipients,
} from "./recipients";

const readGpgId: ReadGpgId = (folder) => {
  // Names go in as separate parts, so that "#", "?" and "%" are encoded.
  const file = new File(
    `file://${appPaths.store}`,
    ...folder.split("/").filter(Boolean),
    ".gpg-id",
  );
  return file.exists ? file.textSync() : null;
};

/** A check for one operation; do not keep it. */
export function storeRecipientCheck(): SameRecipients {
  return recipientCheck(readGpgId);
}
