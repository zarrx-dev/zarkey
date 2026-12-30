import {
  commitAndPushBranch,
  FfiError,
  fetchSyncStatusBranch,
  GitAuth,
  pullStoreBranch,
  type SyncStatus,
  syncStatus,
} from "@zarkey/native";
import { errorDetail, keyExpiredText } from "./error-text";
import { fileExists, readTextFile } from "./files";
import { appPaths } from "./paths";

export type Remote = {
  url: string | null;
  auth: "ssh" | "https";
  username?: string;
  branch?: string;
};

/** User name sent with an HTTPS token when none was given. */
export const DEFAULT_HTTPS_USERNAME = "x-access-token";

/** A sync failure whose message is safe to show. */
export class SyncError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SyncError";
  }
}

export function describeError(error: unknown): string {
  if (error instanceof SyncError) return error.message;
  if (FfiError.instanceOf(error)) {
    if (error.inner.kind === "recipient-not-found") {
      const recipient = errorDetail(error.inner.message);
      return recipient
        ? `This phone doesn't have the key for ${recipient} yet. Sync on a device that has it.`
        : "This phone doesn't have all the keys for this store yet. Sync on a device that has them.";
    }
    if (error.inner.kind === "key-expired") {
      return keyExpiredText(error.inner.message);
    }
    return error.inner.message;
  }
  if (error instanceof Error) return error.message;
  return "Something went wrong";
}

/** The store's remote, or null for a local-only store. */
export async function loadRemote(): Promise<Remote | null> {
  if (!fileExists(appPaths.remote)) return null;
  try {
    const parsed: unknown = JSON.parse(await readTextFile(appPaths.remote));
    if (typeof parsed !== "object" || parsed === null) return null;
    const record = parsed as Record<string, unknown>;
    const url = typeof record.url === "string" ? record.url : null;
    const kind = record.auth ?? record.kind;
    const auth = kind === "https" || (url?.startsWith("https://") ?? false);
    return {
      url,
      auth: auth ? "https" : "ssh",
      username:
        typeof record.username === "string" && record.username
          ? record.username
          : undefined,
      branch:
        typeof record.branch === "string" && record.branch
          ? record.branch
          : undefined,
    };
  } catch {
    throw new SyncError("The remote settings could not be read");
  }
}

/** Credentials for the remote, read from the private files of the app. */
export async function remoteAuth(remote: Remote): Promise<GitAuth> {
  if (remote.auth === "https") {
    if (!fileExists(appPaths.gitHttpsToken)) {
      throw new SyncError("The access token for this store is missing");
    }
    const token = (await readTextFile(appPaths.gitHttpsToken)).trim();
    return new GitAuth.Https({
      username: remote.username ?? DEFAULT_HTTPS_USERNAME,
      token,
    });
  }
  if (!fileExists(appPaths.gitSshKey)) {
    throw new SyncError("The SSH key for this store is missing");
  }
  return new GitAuth.Ssh({
    privateKey: await readTextFile(appPaths.gitSshKey),
    passphrase: undefined,
  });
}

export type PullOutcome =
  | "up-to-date"
  | "fast-forwarded"
  | "ahead"
  | "diverged"
  | string;

/** Fetch and fast-forward, then push anything that is only local. */
export async function pullRemote(remote: Remote): Promise<PullOutcome> {
  const auth = await remoteAuth(remote);
  const outcome = await pullStoreBranch(appPaths.store, auth, remote.branch);
  if (outcome === "diverged") {
    throw new SyncError("This phone and the remote have different changes");
  }
  if (outcome === "ahead") {
    await commitAndPushBranch(appPaths.store, "Sync", auth, remote.branch);
  }
  return outcome;
}

/** Commit every change and push it. */
export async function pushRemote(
  remote: Remote,
  message: string,
): Promise<void> {
  const auth = await remoteAuth(remote);
  await commitAndPushBranch(appPaths.store, message, auth, remote.branch);
}

/** Fetch the remote branch and return how this phone stands against it. */
export async function fetchRemoteStatus(remote: Remote): Promise<SyncStatus> {
  const auth = await remoteAuth(remote);
  return fetchSyncStatusBranch(appPaths.store, auth, remote.branch);
}

/** Unix seconds of the last successful sync, or null. */
export function lastSyncTime(): number | null {
  try {
    const last = syncStatus(appPaths.store).lastSync;
    return last === undefined ? null : Number(last);
  } catch {
    return null;
  }
}
