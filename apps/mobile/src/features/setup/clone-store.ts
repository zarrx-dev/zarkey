/** Cloning next to the store, for the remote screen and for filling an empty clone. */
import {
  CloneOutcome,
  cloneStoreFrom,
  type GitAuth,
  replaceStore,
} from "@zarkey/native";
import { appPaths, incomingStorePath } from "../../lib/paths";
import { ensureTrustedSeeded } from "../../lib/trusted-keys";
import { removeIfPresent, removeIncomingStores } from "./setup-files";
import type { CloneResult } from "./setup-flow";

const results: Record<CloneOutcome, CloneResult> = {
  [CloneOutcome.Cloned]: "cloned",
  [CloneOutcome.Empty]: "empty",
  [CloneOutcome.NoStore]: "no-store",
  [CloneOutcome.ChooseBranch]: "choose-branch",
};

/** A new folder for one clone, after clearing those of earlier attempts. */
export function freshIncomingStore(): string {
  removeIncomingStores();
  return incomingStorePath();
}

/** `incoming` is left in place only for "cloned" and "empty". */
export async function cloneInto(
  incoming: string,
  url: string,
  auth: GitAuth,
  branch: string | undefined,
  signal?: AbortSignal,
): Promise<CloneResult> {
  const outcome = await cloneStoreFrom(
    url,
    incoming,
    auth,
    branch,
    signal ? { signal } : undefined,
  );
  return results[outcome];
}

/** The finished clone takes the store's place. */
export function takeClonedStore(incoming: string): void {
  replaceStore(incoming, appPaths.store);
  // The trusted list belonged to the store that was replaced; seed it as for a first clone.
  removeIfPresent(appPaths.trustedKeys);
  removeIfPresent(appPaths.localFolders);
  removeIfPresent(appPaths.recent);
  ensureTrustedSeeded();
}
