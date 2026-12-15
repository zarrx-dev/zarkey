import {
  addEntryPublic,
  deleteEntry,
  type EntryView,
  FfiError,
  listEntries,
  readEntry,
  readEntryWithPassword,
  renameEntry,
  replaceEntryPublic,
  writeEntry,
} from "@zarkey/native";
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
import {
  indexRenameEntry,
  indexSyncEntry,
} from "../../modules/zarkey-keystore";
import { appLineOf, syncAutofillIndex } from "./autofill-index";
import {
  compareEntries,
  describeEntry,
  type EntryDisplay,
  normalizeEntryPath,
} from "./entry-path";
import { directoryExists, readSettings, readTextFile } from "./files";
import {
  describeError,
  lastSyncTime,
  loadRemote,
  pullRemote,
  pushRemote,
} from "./git-sync";
import type { Move } from "./move-plan";
import { appPaths } from "./paths";
import { useSession } from "./session";
import {
  ensureTrustedSeeded,
  findNewKeys,
  type NewKey,
  trustedFingerprints,
} from "./trusted-keys";
import { catchUpTrustedKeys } from "./trusted-keys-sync";

/** Longest a save that waits for its push holds the caller. */
const PUSH_WAIT_MS = 10_000;

/** Longest a store write may take before it counts as failed. */
const SAVE_TIMEOUT_MS = 30_000;
/** Longest one sync job may hold the queue; a hung network call then stops blocking later ones. */
const SYNC_TIMEOUT_MS = 90_000;

/** Rejects when `work` has not settled in `ms`, so a hang becomes an error. */
function withTimeout<T>(
  work: Promise<T>,
  ms: number,
  what: string,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error(`${what} took too long and was stopped`)),
      ms,
    );
    work.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

export type SyncPhase = "idle" | "syncing" | "synced" | "failed";

export type SyncState = {
  phase: SyncPhase;
  /** Unix seconds of the last successful sync. */
  lastSync: number | null;
  error: string | null;
};

export type SaveResult =
  | { ok: true; path: string }
  | { ok: false; reason: "exists" | "invalid" | "failed"; message?: string };

type Vault = {
  /** False until the first load; true when the store folder is missing. */
  loaded: boolean;
  hasStore: boolean;
  entries: EntryDisplay[];
  /** Store recipients this phone has not trusted yet, from the store as last loaded. */
  newKeys: NewKey[];
  sync: SyncState;
  /** Read the list from disk. */
  reload: () => void;
  /** Pull from the remote, then reload. A store without a remote only reloads. */
  syncNow: () => Promise<void>;
  /** Pull once per app run, unless auto sync is off. */
  syncOnOpen: () => void;
  read: (path: string) => Promise<EntryView>;
  /**
   * Open an entry that is protected with a password only. The result stays in memory for
   * `read` until the entry is saved or deleted; the password is never kept.
   */
  readWithPassword: (path: string, password: string) => Promise<EntryView>;
  /** Whether `read` currently serves this entry from a password open. */
  isPasswordOpened: (path: string) => boolean;
  /**
   * `awaitPush` resolves only after the push of the change ended (or after ten seconds).
   * `publicKeyOnly` replaces (and renames) an existing entry from public keys alone, with no
   * unlock; the whole entry is given, as nothing is read first.
   */
  save: (
    entry: EntryView,
    path: string,
    originalPath: string | null,
    options?: { awaitPush?: boolean; publicKeyOnly?: boolean },
  ) => Promise<SaveResult>;
  remove: (path: string) => Promise<boolean>;
  /**
   * Rename entries in the store, keeping their history. Each item is a list of renames done
   * one after another; an item that fails part way is put back. The list is read once at the
   * end. Resolves with whether each item moved.
   */
  move: (items: Move[][]) => Promise<boolean[]>;
};

const VaultContext = createContext<Vault | null>(null);

function isKind(error: unknown, kind: string): boolean {
  return FfiError.instanceOf(error) && error.inner.kind === kind;
}

export function VaultProvider({ children }: { children: ReactNode }) {
  const session = useSession();
  const [loaded, setLoaded] = useState(false);
  const [hasStore, setHasStore] = useState(false);
  const [entries, setEntries] = useState<EntryDisplay[]>([]);
  const [newKeys, setNewKeys] = useState<NewKey[]>([]);
  const [sync, setSync] = useState<SyncState>({
    phase: "idle",
    lastSync: null,
    error: null,
  });
  const sessionRef = useRef(session);
  sessionRef.current = session;
  const syncing = useRef(false);
  const syncedOnOpen = useRef(false);
  const entriesRef = useRef<EntryDisplay[]>([]);
  /** Entries opened with a password, in memory only, until saved or deleted. */
  const passwordOpened = useRef(new Map<string, EntryView>());
  // Nothing opened with a password outlives the unlocked session.
  useEffect(() => {
    if (!session.unlocked) passwordOpened.current.clear();
  }, [session.unlocked]);

  const reload = useCallback(() => {
    if (!directoryExists(appPaths.store)) {
      setHasStore(false);
      setEntries([]);
      entriesRef.current = [];
      setNewKeys([]);
      setLoaded(true);
      return;
    }
    // The trusted list exists before any sync can bring in a key.
    ensureTrustedSeeded();
    setNewKeys(findNewKeys());
    try {
      const list = listEntries(appPaths.store)
        .map(describeEntry)
        .sort(compareEntries);
      setEntries(list);
      entriesRef.current = list;
      setHasStore(true);
      setSync((state) =>
        state.lastSync === null
          ? { ...state, lastSync: lastSyncTime() }
          : state,
      );
    } catch {
      setEntries([]);
      entriesRef.current = [];
      setHasStore(true);
    }
    setLoaded(true);
  }, []);

  // Sync jobs run one after another; a pull is dropped while another job runs,
  // a push after a change always waits its turn.
  const queue = useRef<Promise<void>>(Promise.resolve());
  const pendingJobs = useRef(0);
  const runSync = useCallback(
    (work: () => Promise<void>, dropIfBusy: boolean): Promise<void> => {
      if (dropIfBusy && syncing.current) return Promise.resolve();
      const job = async () => {
        syncing.current = true;
        setSync((state) => ({ ...state, phase: "syncing", error: null }));
        try {
          await withTimeout(work(), SYNC_TIMEOUT_MS, "The sync");
          setSync({ phase: "synced", lastSync: lastSyncTime(), error: null });
        } catch (error) {
          setSync((state) => ({
            phase: "failed",
            lastSync: state.lastSync ?? lastSyncTime(),
            error: describeError(error),
          }));
        } finally {
          pendingJobs.current -= 1;
          if (pendingJobs.current <= 0) {
            pendingJobs.current = 0;
            syncing.current = false;
          }
        }
      };
      pendingJobs.current += 1;
      syncing.current = true;
      const next = queue.current.then(job);
      queue.current = next;
      return next;
    },
    [],
  );

  const syncNow = useCallback(async () => {
    if (!directoryExists(appPaths.store)) {
      reload();
      return;
    }
    try {
      ensureTrustedSeeded();
      const remote = await loadRemote();
      if (!remote) {
        reload();
        setSync({ phase: "idle", lastSync: null, error: null });
        return;
      }
      await runSync(async () => {
        await pullRemote(remote);
        // The sync is complete here: bring entries up to date for trusted keys, quietly.
        await catchUpTrustedKeys(sessionRef.current, remote);
      }, true);
    } catch (error) {
      setSync((state) => ({
        ...state,
        phase: "failed",
        error: describeError(error),
      }));
    }
    reload();
  }, [reload, runSync]);

  const syncOnOpen = useCallback(() => {
    if (syncedOnOpen.current) return;
    syncedOnOpen.current = true;
    reload();
    if (readSettings().autoSync) void syncNow();
  }, [reload, syncNow]);

  /** Push in the background after a local change; the change is already saved. */
  const pushChange = useCallback(
    async (message: string) => {
      try {
        const remote = await loadRemote();
        if (!remote) return;
        await runSync(async () => {
          await pushRemote(remote, message);
        }, false);
      } catch (error) {
        setSync((state) => ({
          ...state,
          phase: "failed",
          error: describeError(error),
        }));
      }
    },
    [runSync],
  );

  const read = useCallback(
    async (path: string) => {
      const passphrase = session.getPassphrase();
      if (passphrase === null) {
        passwordOpened.current.clear();
        throw new Error("Locked");
      }
      const opened = passwordOpened.current.get(path);
      if (opened) return opened;
      const keys = await session.readSecretKeys();
      const view = await readEntry(appPaths.store, path, keys, passphrase);
      // Autofill finds an app's entries from this index without decrypting anything.
      syncAutofillIndex(path, view);
      return view;
    },
    [session],
  );

  const readWithPassword = useCallback(
    async (path: string, password: string) => {
      const view = await readEntryWithPassword(appPaths.store, path, password);
      passwordOpened.current.set(path, view);
      return view;
    },
    [],
  );

  const isPasswordOpened = useCallback(
    (path: string) => passwordOpened.current.has(path),
    [],
  );

  const save = useCallback(
    async (
      entry: EntryView,
      rawPath: string,
      originalPath: string | null,
      options?: { awaitPush?: boolean; publicKeyOnly?: boolean },
    ): Promise<SaveResult> => {
      const path = normalizeEntryPath(rawPath);
      if (!path) return { ok: false, reason: "invalid" };
      const renamed = originalPath !== null && originalPath !== path;
      const taken = entriesRef.current.some(
        (item) => item.path.toLowerCase() === path.toLowerCase(),
      );
      if ((originalPath === null || renamed) && taken) {
        // Allow only a change of letter case on the entry's own name.
        const own =
          originalPath !== null &&
          originalPath.toLowerCase() === path.toLowerCase();
        if (!own) return { ok: false, reason: "exists" };
      }
      try {
        const write = async () => {
          if (originalPath === null) {
            // A new entry needs only public keys: no unlock.
            const ownPublicKey = await readTextFile(appPaths.phonePublicKey);
            await addEntryPublic(
              appPaths.store,
              path,
              entry,
              ownPublicKey,
              trustedFingerprints(),
            );
            return;
          }
          if (options?.publicKeyOnly) {
            const ownPublicKey = await readTextFile(appPaths.phonePublicKey);
            await replaceEntryPublic(
              appPaths.store,
              originalPath,
              path,
              entry,
              ownPublicKey,
              trustedFingerprints(),
            );
            return;
          }
          const key = await session.readSecretKey();
          const trusted = trustedFingerprints();
          if (renamed) {
            renameEntry(appPaths.store, originalPath, path);
            try {
              await writeEntry(appPaths.store, path, entry, key, trusted);
            } catch (error) {
              renameEntry(appPaths.store, path, originalPath);
              throw error;
            }
          } else {
            await writeEntry(appPaths.store, path, entry, key, trusted);
          }
        };
        await withTimeout(write(), SAVE_TIMEOUT_MS, "Saving");
      } catch (error) {
        if (isKind(error, "already-exists")) {
          return { ok: false, reason: "exists" };
        }
        return { ok: false, reason: "failed", message: describeError(error) };
      }
      if (originalPath !== null) passwordOpened.current.delete(originalPath);
      passwordOpened.current.delete(path);
      if (renamed && originalPath !== null) {
        void indexRenameEntry(originalPath, path);
      }
      void indexSyncEntry(path, appLineOf(entry));
      reload();
      const pushed = pushChange(
        originalPath === null
          ? `Add ${path}`
          : renamed
            ? `Rename ${originalPath} to ${path}`
            : `Update ${path}`,
      );
      if (options?.awaitPush) {
        await Promise.race([
          pushed,
          new Promise<void>((resolve) => setTimeout(resolve, PUSH_WAIT_MS)),
        ]);
      }
      return { ok: true, path };
    },
    [session, reload, pushChange],
  );

  const remove = useCallback(
    async (path: string) => {
      try {
        deleteEntry(appPaths.store, path);
      } catch {
        return false;
      }
      passwordOpened.current.delete(path);
      void indexRenameEntry(path, null);
      reload();
      void pushChange(`Delete ${path}`);
      return true;
    },
    [reload, pushChange],
  );

  const move = useCallback(
    async (items: Move[][]) => {
      const results: boolean[] = [];
      let count = 0;
      for (const moves of items) {
        const done: Move[] = [];
        try {
          for (const step of moves) {
            renameEntry(appPaths.store, step.from, step.to);
            done.push(step);
          }
          for (const step of moves) {
            passwordOpened.current.delete(step.from);
            passwordOpened.current.delete(step.to);
            await indexRenameEntry(step.from, step.to);
          }
          count += moves.length;
          results.push(true);
        } catch {
          for (const step of done.reverse()) {
            try {
              renameEntry(appPaths.store, step.to, step.from);
            } catch {
              // Nothing more can be done for this one; the reload shows where it is.
            }
          }
          results.push(false);
        }
        // Let the screen draw between items.
        await Promise.resolve();
      }
      reload();
      if (count > 0) {
        void pushChange(count === 1 ? "Move 1 entry" : `Move ${count} entries`);
      }
      return results;
    },
    [reload, pushChange],
  );

  const value = useMemo<Vault>(
    () => ({
      loaded,
      hasStore,
      entries,
      newKeys,
      sync,
      reload,
      syncNow,
      syncOnOpen,
      read,
      readWithPassword,
      isPasswordOpened,
      save,
      remove,
      move,
    }),
    [
      loaded,
      hasStore,
      entries,
      newKeys,
      sync,
      reload,
      syncNow,
      syncOnOpen,
      read,
      readWithPassword,
      isPasswordOpened,
      save,
      remove,
      move,
    ],
  );

  return (
    <VaultContext.Provider value={value}>{children}</VaultContext.Provider>
  );
}

export function useVault(): Vault {
  const vault = useContext(VaultContext);
  if (!vault) throw new Error("useVault needs a VaultProvider");
  return vault;
}
