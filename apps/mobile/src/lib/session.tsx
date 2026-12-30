import {
  FfiError,
  importSecretKey,
  inspectKeyFile,
  KeyFileKind_Tags,
  PassphrasePeriod,
} from "@zarkey/native";
import { File } from "expo-file-system";
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { AppState, StyleSheet, View } from "react-native";
import {
  biometricsChanged,
  type ClockStamp,
  deleteSecret,
  getClock,
  getRememberedAt,
  hasSecret,
  KeystoreError,
  loadSecret,
  saveSecret,
  setScreenSecure,
} from "../../modules/zarkey-keystore";
import { readTextFile, textToBytes } from "./files";
import {
  DEFAULT_LOCK_MS,
  idleLimitMs,
  idleRemainingMs,
  parseLockAfter,
} from "./idle-lock";
import { readOtherSecretKeys } from "./other-keys";
import { appPaths, PASSPHRASE_ALIAS } from "./paths";
import { useSettings } from "./settings";
import { holdUnlocked, noteUnlockedUse } from "./unlocked-notice";

const UNLOCK_PROMPT = {
  title: "Unlock Zarkey",
  subtitle: "Confirm it is you",
};
const REMEMBER_PROMPT = {
  title: "Remember passphrase",
  subtitle: "Confirm it is you",
};
const HOUR_MS = 60 * 60 * 1000;
/** How far back the wall clock may move before it is treated as tampering. */
const CLOCK_BACK_TOLERANCE_MS = 5 * 60 * 1000;

export type UnlockResult = "ok" | "wrong" | "error";

export type Session = {
  unlocked: boolean;
  /** The passphrase is stored behind the fingerprint; null until checked. */
  remembered: boolean | null;
  /** True when the remembered passphrase was deleted (period ended or restart) and not yet typed again. */
  passphraseRequired: boolean;
  /**
   * Whether a passphrase locks the phone key; false for a key kept without one (its passphrase
   * is the empty string). Null until the saved key was checked.
   */
  keyProtected: boolean | null;
  /** True while the app is the foreground app. */
  foreground: boolean;
  /** Passphrase for the Rust core, only while unlocked. Never log or persist it. */
  getPassphrase: () => string | null;
  /** The phone key, armored, as stored on the phone. */
  readSecretKey: () => Promise<string>;
  /** The phone key first, then every other key imported onto this phone; all armored. */
  readSecretKeys: () => Promise<string[]>;
  /** Ask for the fingerprint and unlock with the remembered passphrase. */
  unlockWithFingerprint: () => Promise<boolean>;
  unlockWithPassphrase: (passphrase: string) => Promise<UnlockResult>;
  /** Store the current passphrase behind the fingerprint. */
  rememberPassphrase: () => Promise<boolean>;
  forgetPassphrase: () => Promise<void>;
  /**
   * The phone's keys were re-protected with `next`: use it from now on, and when it was
   * remembered behind the fingerprint, remember the new one in its place. Returns false when
   * the fingerprint copy could not be updated (it is then removed, so the old passphrase is
   * never offered again).
   */
  replacePassphrase: (next: string) => Promise<boolean>;
  /** Keeps screenshots blocked until the returned function is called, whatever the setting says. */
  holdScreenSecure: () => () => void;
  lock: () => void;
  /**
   * The last lock wants open gated screens closed instead of asking to unlock: nothing was
   * touched for too long, or the unlocked notification was tapped.
   */
  closeOnLock: boolean;
  /** Records a touch; the idle lock counts from the last one. Cheap: no re-render. */
  noteActivity: () => void;
};

const SessionContext = createContext<Session | null>(null);

function periodMs(period: PassphrasePeriod): number | null {
  switch (period) {
    case PassphrasePeriod.Hours24:
      return 24 * HOUR_MS;
    case PassphrasePeriod.Hours72:
      return 72 * HOUR_MS;
    case PassphrasePeriod.Days7:
      return 7 * 24 * HOUR_MS;
    default:
      return null;
  }
}

/** Whether the remembered passphrase must go, by the chosen period and the restart rule. */
function mustForget(
  stamp: ClockStamp | null,
  now: ClockStamp,
  period: PassphrasePeriod,
  afterRestart: boolean,
): boolean {
  const sameBoot =
    stamp !== null &&
    stamp.bootCount !== -1 &&
    now.bootCount !== -1 &&
    stamp.bootCount === now.bootCount;
  if (afterRestart && stamp !== null) {
    if (stamp.bootCount !== -1 && now.bootCount !== -1 && !sameBoot) {
      return true;
    }
  }
  const limit = periodMs(period);
  if (limit === null) return false;
  // Saved before the readings were kept: age unknown, so ask again.
  if (stamp === null) return true;
  const wallAge = now.wallClockMs - stamp.wallClockMs;
  if (wallAge > limit) return true;
  // The clock was set back: the wall clock cannot be trusted.
  if (wallAge < -CLOCK_BACK_TOLERANCE_MS) return true;
  if (sameBoot && now.elapsedRealtimeMs - stamp.elapsedRealtimeMs > limit) {
    return true;
  }
  return false;
}

function requiredMarker(): File {
  return new File(`file://${appPaths.passphraseRequired}`);
}

/** Whether the passphrase was deleted and not typed again, kept across restarts. */
function readPassphraseRequired(): boolean {
  try {
    return requiredMarker().exists;
  } catch {
    return false;
  }
}

/** Sets or clears the marker. Holds no secret; failures are ignored. */
function writePassphraseRequired(required: boolean): void {
  try {
    const marker = requiredMarker();
    if (required) {
      marker.create({ intermediates: true, overwrite: true });
    } else if (marker.exists) {
      marker.delete();
    }
  } catch {
    // The flag simply stays as it was.
  }
}

/** Time since boot, immune to clock changes; the wall clock if the module cannot tell. */
function monotonicNow(): number {
  try {
    return getClock().elapsedRealtimeMs;
  } catch {
    return Date.now();
  }
}

export function SessionProvider({ children }: { children: ReactNode }) {
  const { settings } = useSettings();
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const passphrase = useRef<string | null>(null);
  const [unlocked, setUnlocked] = useState(false);
  const [remembered, setRemembered] = useState<boolean | null>(null);
  const [passphraseRequired, setPassphraseRequired] = useState(
    readPassphraseRequired,
  );
  const [foreground, setForeground] = useState(
    AppState.currentState === "active",
  );
  const backgroundAt = useRef<number | null>(null);
  const keyProtectedRef = useRef<boolean | null>(null);
  const [keyProtected, setKeyProtected] = useState<boolean | null>(null);

  /** Inspects the saved phone key once (or again when forced) and caches whether it has a passphrase. */
  const detectProtection = useCallback(
    async (force = false): Promise<boolean> => {
      if (!force && keyProtectedRef.current !== null) {
        return keyProtectedRef.current;
      }
      try {
        const text = await readTextFile(appPaths.phoneSecretKey);
        const kind = await inspectKeyFile(textToBytes(text));
        const protectedKey =
          kind.tag === KeyFileKind_Tags.SecretKey ? kind.inner.protected : true;
        keyProtectedRef.current = protectedKey;
        setKeyProtected(protectedKey);
        return protectedKey;
      } catch {
        // No key yet or unreadable: assume a passphrase, and look again next time.
        keyProtectedRef.current = null;
        setKeyProtected(true);
        return true;
      }
    },
    [],
  );

  useEffect(() => {
    void detectProtection();
  }, [detectProtection]);

  const [closeOnLock, setCloseOnLock] = useState(false);
  const lastActivity = useRef(monotonicNow());

  const noteActivity = useCallback(() => {
    lastActivity.current = monotonicNow();
    noteUnlockedUse();
  }, []);

  const lock = useCallback(() => {
    passphrase.current = null;
    setCloseOnLock(false);
    setUnlocked(false);
  }, []);

  /** Locks without asking again: open gated screens close. */
  const lockAndClose = useCallback(() => {
    passphrase.current = null;
    setCloseOnLock(true);
    setUnlocked(false);
  }, []);

  /** Deletes the remembered passphrase when its period ended or the phone restarted. */
  const enforceRemembered = useCallback(async () => {
    try {
      // A key without a passphrase has nothing to forget.
      if (!(await detectProtection())) return;
      if (!(await hasSecret(PASSPHRASE_ALIAS))) return;
      const { passphrasePeriod, passphraseAfterRestart } = settingsRef.current;
      if (
        mustForget(
          getRememberedAt(PASSPHRASE_ALIAS),
          getClock(),
          passphrasePeriod,
          passphraseAfterRestart,
        ) ||
        (await biometricsChanged(PASSPHRASE_ALIAS))
      ) {
        await deleteSecret(PASSPHRASE_ALIAS);
        writePassphraseRequired(true);
        setPassphraseRequired(true);
      }
    } catch {
      // Keep what is stored; the next check tries again.
    }
  }, [detectProtection]);

  const refreshRemembered = useCallback(async () => {
    try {
      setRemembered(await hasSecret(PASSPHRASE_ALIAS));
    } catch {
      setRemembered(false);
    }
  }, []);

  const checkRemembered = useCallback(async () => {
    await enforceRemembered();
    await refreshRemembered();
  }, [enforceRemembered, refreshRemembered]);

  // At app start and whenever the period or restart rule changes.
  const { passphrasePeriod, passphraseAfterRestart } = settings;
  // biome-ignore lint/correctness/useExhaustiveDependencies: the two settings are the triggers
  useEffect(() => {
    void checkRemembered();
  }, [checkRemembered, passphrasePeriod, passphraseAfterRestart]);

  // Block screenshots follows the setting (or a screen that holds it on), and is applied again
  // when the app returns.
  const { blockScreenshots } = settings;
  const [secureHolds, setSecureHolds] = useState(0);
  const screenSecure = blockScreenshots || secureHolds > 0;
  useEffect(() => {
    const apply = () => {
      try {
        setScreenSecure(screenSecure);
      } catch {
        // Not available on this platform.
      }
    };
    apply();
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") apply();
    });
    return () => subscription.remove();
  }, [screenSecure]);

  const holdScreenSecure = useCallback(() => {
    setSecureHolds((count) => count + 1);
    let released = false;
    return () => {
      if (released) return;
      released = true;
      setSecureHolds((count) => Math.max(0, count - 1));
    };
  }, []);

  // Auto-lock by time away; "0" locks as soon as the app goes to the background.
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (state) => {
      setForeground(state === "active");
      if (state === "background") {
        backgroundAt.current = monotonicNow();
        if (parseLockAfter(settingsRef.current.lockAfter) === 0) lock();
        return;
      }
      if (state === "active") {
        const left = backgroundAt.current;
        backgroundAt.current = null;
        if (left !== null) {
          const limit =
            parseLockAfter(settingsRef.current.lockAfter) ?? DEFAULT_LOCK_MS;
          if (monotonicNow() - left >= limit) lock();
        }
        void checkRemembered();
      }
    });
    return () => subscription.remove();
  }, [lock, checkRemembered]);

  // While unlocked, this session counts for the notification and the background alarm, which
  // lock it when JavaScript timers would not run. Leaving the screen tree ends the count.
  const { lockAfter } = settings;
  useEffect(() => {
    if (!unlocked) return;
    return holdUnlocked({
      lockAfterMs: parseLockAfter(lockAfter) ?? DEFAULT_LOCK_MS,
      // A tap asks for nothing back; asking for the fingerprint would undo it.
      lock: (reason) => (reason === "tap" ? lockAndClose() : lock()),
    });
  }, [unlocked, lockAfter, lock, lockAndClose]);

  // Auto-lock by no touch: while unlocked in the foreground, lock once the last touch is older
  // than the limit. One timer, set for the time that is left, so a touch costs nothing.
  useEffect(() => {
    if (!unlocked || !foreground) return;
    const limit = idleLimitMs(lockAfter);
    lastActivity.current = monotonicNow();
    let timer: ReturnType<typeof setTimeout>;
    const check = () => {
      const left = idleRemainingMs(lastActivity.current, monotonicNow(), limit);
      if (left <= 0) {
        lockAndClose();
        return;
      }
      timer = setTimeout(check, left);
    };
    timer = setTimeout(check, limit);
    return () => clearTimeout(timer);
  }, [unlocked, foreground, lockAfter, lockAndClose]);

  const readSecretKey = useCallback(
    () => readTextFile(appPaths.phoneSecretKey),
    [],
  );

  const readSecretKeys = useCallback(
    async () => [await readSecretKey(), ...(await readOtherSecretKeys())],
    [readSecretKey],
  );

  const unlockWithFingerprint = useCallback(async () => {
    try {
      await enforceRemembered();
      if (!(await hasSecret(PASSPHRASE_ALIAS))) {
        setRemembered(false);
        return false;
      }
      passphrase.current = await loadSecret(PASSPHRASE_ALIAS, UNLOCK_PROMPT);
      setCloseOnLock(false);
      setUnlocked(true);
      return true;
    } catch (error) {
      // A key the system invalidated is already removed natively.
      if (
        KeystoreError.is(error) &&
        (error.code === "invalidated" || error.code === "not-found")
      ) {
        setRemembered(false);
      }
      return false;
    }
  }, [enforceRemembered]);

  const unlockWithPassphrase = useCallback(
    async (typed: string): Promise<UnlockResult> => {
      try {
        const key = await readTextFile(appPaths.phoneSecretKey);
        await importSecretKey(key, typed);
        await detectProtection(true);
        passphrase.current = typed;
        setCloseOnLock(false);
        setUnlocked(true);
        return "ok";
      } catch (error) {
        if (
          FfiError.instanceOf(error) &&
          error.inner.kind === "wrong-passphrase"
        ) {
          return "wrong";
        }
        return "error";
      }
    },
    [detectProtection],
  );

  const rememberPassphrase = useCallback(async () => {
    const current = passphrase.current;
    if (current === null) return false;
    try {
      await saveSecret(PASSPHRASE_ALIAS, current, REMEMBER_PROMPT);
      setRemembered(true);
      writePassphraseRequired(false);
      setPassphraseRequired(false);
      return true;
    } catch {
      await refreshRemembered();
      return false;
    }
  }, [refreshRemembered]);

  const forgetPassphrase = useCallback(async () => {
    try {
      await deleteSecret(PASSPHRASE_ALIAS);
      writePassphraseRequired(false);
      setPassphraseRequired(false);
    } finally {
      await refreshRemembered();
    }
  }, [refreshRemembered]);

  const replacePassphrase = useCallback(
    async (next: string) => {
      passphrase.current = next;
      if (!(await hasSecret(PASSPHRASE_ALIAS).catch(() => false))) return true;
      try {
        await saveSecret(PASSPHRASE_ALIAS, next, REMEMBER_PROMPT);
        setRemembered(true);
        return true;
      } catch {
        try {
          await deleteSecret(PASSPHRASE_ALIAS);
        } catch {
          // Nothing more can be done; the next check removes a stale copy.
        }
        await refreshRemembered();
        return false;
      }
    },
    [refreshRemembered],
  );

  const value = useMemo<Session>(
    () => ({
      unlocked,
      remembered,
      passphraseRequired,
      keyProtected,
      foreground,
      getPassphrase: () => passphrase.current,
      readSecretKey,
      readSecretKeys,
      unlockWithFingerprint,
      unlockWithPassphrase,
      rememberPassphrase,
      forgetPassphrase,
      replacePassphrase,
      holdScreenSecure,
      lock,
      closeOnLock,
      noteActivity,
    }),
    [
      unlocked,
      remembered,
      passphraseRequired,
      keyProtected,
      foreground,
      readSecretKey,
      readSecretKeys,
      unlockWithFingerprint,
      unlockWithPassphrase,
      rememberPassphrase,
      forgetPassphrase,
      replacePassphrase,
      holdScreenSecure,
      lock,
      closeOnLock,
      noteActivity,
    ],
  );

  // Every touch in the app window counts as activity. The view only listens: it never takes
  // the touch, so taps, scrolls and swipes below it work as before.
  return (
    <SessionContext.Provider value={value}>
      <View style={styles.root} onTouchStart={noteActivity}>
        {children}
      </View>
    </SessionContext.Provider>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
});

export function useSession(): Session {
  const session = useContext(SessionContext);
  if (!session) throw new Error("useSession needs a SessionProvider");
  return session;
}
