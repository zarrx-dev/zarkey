import { requireNativeModule } from "expo";

/**
 * "tap": the unlocked notification was tapped. "time": the lock alarm fired. "phone": the
 * phone locked.
 */
export type LockRequestReason = "tap" | "time" | "phone";

type ZarkeyLockNative = {
  showUnlockedNotice(timeoutMs: number): void;
  extendUnlockedNotice(timeoutMs: number): void;
  clearUnlockedNotice(): void;
  scheduleLock(delayMs: number): void;
  cancelLock(): void;
  watchPhoneLock(): void;
  unwatchPhoneLock(): void;
  addListener(
    name: "onLockRequest",
    listener: (event: { reason: LockRequestReason }) => void,
  ): { remove(): void };
};

let native: ZarkeyLockNative | null | undefined;

function lockNative(): ZarkeyLockNative | null {
  if (native === undefined) {
    try {
      native = requireNativeModule<ZarkeyLockNative>("ZarkeyLock");
    } catch {
      native = null;
    }
  }
  return native;
}

/** Runs a native call; locking must never fail because of the notification or the alarm. */
function quietly(work: (target: ZarkeyLockNative) => void): void {
  try {
    const target = lockNative();
    if (target) work(target);
  } catch {
    // The check on return and the idle timer still lock.
  }
}

/** Shows the "unlocked" notification, which removes itself after `timeoutMs`. Never throws. */
export function showUnlockedNotice(timeoutMs: number): void {
  quietly((target) => target.showUnlockedNotice(timeoutMs));
}

/** Moves its self-removal further out, only while it is still shown. Never throws. */
export function extendUnlockedNotice(timeoutMs: number): void {
  quietly((target) => target.extendUnlockedNotice(timeoutMs));
}

export function clearUnlockedNotice(): void {
  quietly((target) => target.clearUnlockedNotice());
}

/** Asks for a "time" lock request after `delayMs`; Android may be some minutes late. */
export function scheduleLock(delayMs: number): void {
  quietly((target) => target.scheduleLock(delayMs));
}

export function cancelLock(): void {
  quietly((target) => target.cancelLock());
}

/** Asks for a "phone" lock request when the phone locks, until unwatched. Never throws. */
export function watchPhoneLock(): void {
  quietly((target) => target.watchPhoneLock());
}

export function unwatchPhoneLock(): void {
  quietly((target) => target.unwatchPhoneLock());
}

export function onLockRequest(
  listener: (reason: LockRequestReason) => void,
): () => void {
  try {
    const subscription = lockNative()?.addListener("onLockRequest", (event) =>
      listener(event.reason),
    );
    return () => subscription?.remove();
  } catch {
    return () => undefined;
  }
}
