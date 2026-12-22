/** Decisions of the setup screens. No native imports, so it can be unit tested. */

/** "add" is adding a remote to the existing store from Settings. */
export type SetupMode = "clone" | "new" | "local" | "add";

/** Null when missing or unknown: a missing mode must never mean clone, which replaces the store. */
export function parseMode(
  value: string | string[] | undefined,
): SetupMode | null {
  const text = Array.isArray(value) ? value[0] : value;
  return text === "clone" ||
    text === "new" ||
    text === "local" ||
    text === "add"
    ? text
    : null;
}

export type Connection =
  | { result: "connected" }
  | { result: "other-store"; branch: string | undefined }
  | { result: "not-empty" }
  | { result: "diverged" }
  | { result: "choose-branch" }
  | { result: "cancelled" };

export type ConnectStep =
  | { kind: "connected" }
  | { kind: "offer-store"; branch: string }
  | { kind: "ask-branch" }
  | { kind: "form" }
  | { kind: "failed"; chip: string };

/** What follows a connect attempt. `entries` is null when the phone's store cannot be listed. */
export function connectStep(
  connection: Connection,
  entries: number | null,
  cancelled: boolean,
): ConnectStep {
  // Even after a cancel: the store may be on the remote, and that must not be hidden.
  if (connection.result === "connected") return { kind: "connected" };
  if (cancelled) return { kind: "form" };
  switch (connection.result) {
    case "cancelled":
      return { kind: "form" };
    case "choose-branch":
      return { kind: "ask-branch" };
    case "other-store":
      if (entries !== 0) {
        return {
          kind: "failed",
          chip: "This remote already has another store",
        };
      }
      return connection.branch
        ? { kind: "offer-store", branch: connection.branch }
        : { kind: "ask-branch" };
    case "not-empty":
      return { kind: "failed", chip: "This repository is not empty" };
    case "diverged":
      return {
        kind: "failed",
        chip: "This phone and the remote have different changes",
      };
  }
}

export type CloneResult = "cloned" | "empty" | "no-store" | "choose-branch";

export type CloneStep =
  | { kind: "take" }
  | { kind: "ask-branch" }
  | { kind: "failed"; chip: string };

/** What follows a clone on the remote screen. */
export function cloneStep(result: CloneResult): CloneStep {
  switch (result) {
    case "cloned":
    case "empty":
      return { kind: "take" };
    case "no-store":
      return { kind: "failed", chip: "No store in this repository" };
    case "choose-branch":
      return { kind: "ask-branch" };
  }
}

/** Whether an error's text says the remote lacks the named branch. */
export function namesMissingBranch(text: string): boolean {
  return /no branch/i.test(text);
}

/** Clones with `branch`; when the remote has none of that name, once more without one. */
export async function withBranchFallback<T>(
  branch: string | undefined,
  clone: (branch: string | undefined) => Promise<T>,
  isMissingBranch: (error: unknown) => boolean,
): Promise<T> {
  try {
    return await clone(branch);
  } catch (error) {
    if (branch === undefined || !isMissingBranch(error)) throw error;
    return clone(undefined);
  }
}

/** A cancel hides an error, but never one that came after the store was connected. */
export function showsFailure(connected: boolean, cancelled: boolean): boolean {
  return connected || !cancelled;
}

export type ContinueTarget = "phone-key" | "add-phone" | "created" | "back";

/** Where Continue goes from the remote screen's done view. */
export function continueTarget(
  mode: "clone" | "new" | "add",
  /** The phone's store was replaced by the one on the remote. */
  tookStore: boolean,
  phoneIncluded: boolean,
): ContinueTarget {
  if (mode === "clone") return "phone-key";
  if (tookStore && !phoneIncluded) return "add-phone";
  return mode === "add" ? "back" : "created";
}
