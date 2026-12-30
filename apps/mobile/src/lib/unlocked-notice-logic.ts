/**
 * Which sessions are unlocked (the app and the autofill activity each have one), and what the
 * "unlocked" notification, the background lock alarm and the phone lock watch should do about it.
 */

/** How long after the lock time the notification removes itself if nothing else did. */
export const BACKSTOP_MS = 10 * 60 * 1000;
/** Touches extend the notification at most this often. */
export const EXTEND_EVERY_MS = 60 * 1000;

export type UnlockedSession = {
  /** "Stays unlocked" in milliseconds; 0 locks on leaving, with no notification or alarm. */
  lockAfterMs: number;
  /** Told why: a tap locks differently from the alarm and the phone locking. */
  lock: (reason: LockReason) => void;
};

/** A tap on the notification, the alarm, or the phone locking. */
export type LockReason = "tap" | "time" | "phone";

export type NoticeEffects = {
  show(timeoutMs: number): void;
  extend(timeoutMs: number): void;
  clear(): void;
  scheduleLock(delayMs: number): void;
  cancelLock(): void;
  /** Asks to be told when the phone locks. Asking again changes nothing. */
  watchPhone(): void;
  unwatchPhone(): void;
};

export type UnlockedNotice = {
  /** A session unlocked. Call the result when it locks or goes away. */
  hold(session: UnlockedSession): () => void;
  /** The app went to the background (true) or returned (false). */
  setAway(away: boolean): void;
  /** The app is in use. */
  touch(): void;
  lockRequested(reason: LockReason): void;
  /**
   * While held, the phone locking is ignored, not postponed: a form keeps what was typed. Call
   * the result to end the hold.
   */
  holdPhoneLock(): () => void;
};

export function createUnlockedNotice(
  effects: NoticeEffects,
  now: () => number,
  startsAway = false,
): UnlockedNotice {
  const sessions = new Set<UnlockedSession>();
  let away = startsAway;
  let extendedAt = 0;
  let phoneHolds = 0;

  /** The newest session read the setting last. */
  const limit = () => [...sessions].at(-1)?.lockAfterMs ?? 0;

  const none = () => {
    effects.clear();
    effects.cancelLock();
  };

  const post = () => {
    const ms = limit();
    if (ms === 0) {
      none();
      return;
    }
    extendedAt = now();
    effects.show(ms + BACKSTOP_MS);
    if (away) effects.scheduleLock(ms);
  };

  const extend = () => {
    extendedAt = now();
    effects.extend(limit() + BACKSTOP_MS);
  };

  return {
    hold(session) {
      sessions.add(session);
      // Whatever the lock time and the notification permission.
      effects.watchPhone();
      post();
      return () => {
        if (sessions.delete(session) && sessions.size === 0) {
          none();
          effects.unwatchPhone();
        }
      };
    },
    setAway(next) {
      away = next;
      if (!away) {
        effects.cancelLock();
        return;
      }
      const ms = limit();
      if (ms === 0) return;
      // The self-removal counts from the moment of leaving.
      extend();
      effects.scheduleLock(ms);
    },
    touch() {
      if (limit() === 0) return;
      if (now() - extendedAt >= EXTEND_EVERY_MS) extend();
    },
    lockRequested(reason) {
      // An alarm that was on its way while the user came back: the check on return decided.
      if (reason === "time" && !away) {
        if (sessions.size > 0) post();
        return;
      }
      if (reason === "phone" && phoneHolds > 0) return;
      const held = [...sessions];
      sessions.clear();
      none();
      effects.unwatchPhone();
      for (const session of held) session.lock(reason);
    },
    holdPhoneLock() {
      phoneHolds += 1;
      let released = false;
      return () => {
        if (released) return;
        released = true;
        phoneHolds -= 1;
      };
    },
  };
}
