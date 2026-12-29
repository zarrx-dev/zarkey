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
import { readLocalFolders, writeLocalFolders } from "./local-folders";
import {
  holdsEntry,
  removeFolder,
  renameFolders,
  revertFolders,
  sameFolders,
  tidyFolders,
} from "./local-folders-logic";
import {
  foldersAfterMove,
  keepsRecipients,
  type Move,
  type NameProblem,
  type PlanItem,
  planRename,
  planUndo,
} from "./move-plan";
import { appPaths } from "./paths";
import { dropRecent, renameRecent } from "./recent";
import type { SameRecipients } from "./recipients";
import { storeRecipientCheck } from "./recipients-store";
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
  | {
      ok: false;
      reason: "exists" | "invalid" | "recipients" | "failed";
      message?: string;
    };

/** What `undoMove` needs to take a move back. */
export type MoveRecord = {
  /** The entry renames that happened, in order. */
  moves: Move[];
  /** The local folders before the move, and as the move left them. */
  foldersBefore: string[];
  foldersAfter: string[];
};

export type RenameResult =
  | { ok: true; target: string; record: MoveRecord }
  | { ok: false; reason: NameProblem | "same" | "recipients" | "failed" };

/** Entry renames, not items: how many went back and how many could not. */
export type UndoResult = { restored: number; skipped: number };

type FolderChange = (folders: string[]) => string[];
const keepFolders: FolderChange = (folders) => folders;

/**
 * Renames one after another, keeping what is held per path in step. When one
 * fails the earlier ones are put back. Nothing is renamed when an entry would get other
 * recipients: a sync may have changed them since the plan was made.
 */
async function renameAll(
  moves: Move[],
  passwordOpened: Map<string, EntryView>,
  sameRecipients: SameRecipients,
): Promise<boolean> {
  if (!keepsRecipients(moves, sameRecipients)) return false;
  const done: Move[] = [];
  try {
    for (const step of moves) {
      renameEntry(appPaths.store, step.from, step.to);
      done.push(step);
    }
    for (const step of moves) {
      passwordOpened.delete(step.from);
      passwordOpened.delete(step.to);
      await indexRenameEntry(step.from, step.to);
    }
    renameRecent(moves);
    return true;
  } catch {
    for (const step of done.reverse()) {
      try {
        renameEntry(appPaths.store, step.to, step.from);
      } catch {
        // Nothing more can be done for this one; the reload shows where it is.
      }
    }
    return false;
  }
}

type Vault = {
  /** False until the first load; true when the store folder is missing. */
  loaded: boolean;
  hasStore: boolean;
  entries: EntryDisplay[];
  /** Folders without an entry, kept on this phone only. */
  localFolders: string[];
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
   * Carry out the items of `planMove`, keeping the history of the entries. An item that fails
   * part way is put back. Folders left empty stay as local folders. Resolves with whether each
   * item moved, and the record for `undoMove`.
   */
  move: (
    items: PlanItem[],
  ) => Promise<{ results: boolean[]; record: MoveRecord }>;
  /** Rename the last segment of a folder, all or nothing. */
  renameFolder: (folder: string, name: string) => Promise<RenameResult>;
  /** Put a move back as far as it still can be; no entry is overwritten. */
  undoMove: (record: MoveRecord) => Promise<UndoResult>;
  /** Add an empty folder. Check the name with `checkFolderName` first. */
  createFolder: (path: string) => void;
  /** Drop an empty folder; false, with nothing changed, when an entry lies beneath it. */
  removeLocalFolder: (path: string) => boolean;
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
  const [localFolders, setLocalFolders] = useState<string[]>([]);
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

  /** Renames under way. The entries read meanwhile are not what they will end up as. */
  const renaming = useRef(0);

  // The one place the local folders change. The file is read and written with no
  // await between, so a reload during another action cannot lose a change.
  const changeFolders = useCallback((change: FolderChange) => {
    const stored = readLocalFolders();
    const changed = change(stored);
    const tidy = tidyFolders(
      changed,
      entriesRef.current.map((entry) => entry.path),
    );
    // A folder filled by a half done rename may be empty again: tidy the file later.
    const next = renaming.current > 0 ? changed : tidy;
    if (!sameFolders(stored, next)) writeLocalFolders(next);
    setLocalFolders(tidy);
  }, []);

  const load = useCallback(
    (change: FolderChange) => {
      if (!directoryExists(appPaths.store)) {
        setHasStore(false);
        setEntries([]);
        entriesRef.current = [];
        setLocalFolders([]);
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
      changeFolders(change);
      setLoaded(true);
    },
    [changeFolders],
  );

  const reload = useCallback(() => load(keepFolders), [load]);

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
      // A new path must not change which keys can open the entry. The check does not
      // throw: a .gpg-id it cannot read counts as different.
      if (renamed && !storeRecipientCheck()(originalPath, path)) {
        return { ok: false, reason: "recipients" };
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
        renameRecent([{ from: originalPath, to: path }]);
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
      dropRecent(path);
      reload();
      void pushChange(`Delete ${path}`);
      return true;
    },
    [reload, pushChange],
  );

  /** Each list is all or nothing on its own. The caller reads the list afterwards. */
  const renameEach = useCallback(async (lists: Move[][]) => {
    const results: boolean[] = [];
    const sameRecipients = storeRecipientCheck();
    renaming.current += 1;
    try {
      for (const moves of lists) {
        results.push(
          await renameAll(moves, passwordOpened.current, sameRecipients),
        );
        // Let the screen draw between items.
        await Promise.resolve();
      }
    } finally {
      renaming.current -= 1;
    }
    return results;
  }, []);

  const move = useCallback(
    async (items: PlanItem[]) => {
      const before = entriesRef.current.map((entry) => entry.path);
      const foldersBefore = tidyFolders(readLocalFolders(), before);
      const results = await renameEach(items.map((item) => item.moves));
      const done = items.filter((_, i) => results[i]);
      const moves = done.flatMap((item) => item.moves);
      const change: FolderChange = (folders) =>
        foldersAfterMove(folders, done, before);
      load(change);
      const record: MoveRecord = {
        moves,
        foldersBefore,
        foldersAfter: tidyFolders(
          change(foldersBefore),
          entriesRef.current.map((entry) => entry.path),
        ),
      };
      const count = moves.length;
      if (count > 0) {
        void pushChange(count === 1 ? "Move 1 entry" : `Move ${count} entries`);
      }
      return { results, record };
    },
    [renameEach, load, pushChange],
  );

  const renameFolder = useCallback(
    async (folder: string, name: string): Promise<RenameResult> => {
      const before = entriesRef.current.map((entry) => entry.path);
      const foldersBefore = tidyFolders(readLocalFolders(), before);
      const plan = planRename(
        folder,
        name,
        before,
        readLocalFolders(),
        storeRecipientCheck(),
      );
      if (!plan.ok) return plan;
      const [renamed] = await renameEach([plan.moves]);
      const change: FolderChange = (folders) =>
        renameFolders(folders, folder, plan.target);
      load(renamed ? change : keepFolders);
      if (!renamed) return { ok: false, reason: "failed" };
      const record: MoveRecord = {
        moves: plan.moves,
        foldersBefore,
        foldersAfter: tidyFolders(
          change(foldersBefore),
          entriesRef.current.map((entry) => entry.path),
        ),
      };
      if (plan.moves.length > 0) void pushChange("Rename folder");
      return { ok: true, target: plan.target, record };
    },
    [renameEach, load, pushChange],
  );

  const undoMove = useCallback(
    async (record: MoveRecord): Promise<UndoResult> => {
      let now: string[];
      try {
        now = listEntries(appPaths.store);
      } catch {
        return { restored: 0, skipped: record.moves.length };
      }
      const plan = planUndo(record.moves, now, storeRecipientCheck());
      const results = await renameEach(plan.moves.map((step) => [step]));
      const restored = results.filter(Boolean).length;
      load((folders) =>
        revertFolders(folders, record.foldersBefore, record.foldersAfter),
      );
      if (restored > 0) void pushChange("Undo move");
      return { restored, skipped: record.moves.length - restored };
    },
    [renameEach, load, pushChange],
  );

  const createFolder = useCallback(
    (path: string) => {
      const folder = normalizeEntryPath(path);
      if (folder) changeFolders((folders) => [...folders, folder]);
    },
    [changeFolders],
  );

  const removeLocalFolder = useCallback(
    (path: string) => {
      const paths = entriesRef.current.map((entry) => entry.path);
      if (holdsEntry(paths, path)) return false;
      changeFolders((folders) => removeFolder(folders, path));
      return true;
    },
    [changeFolders],
  );

  const value = useMemo<Vault>(
    () => ({
      loaded,
      hasStore,
      entries,
      localFolders,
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
      renameFolder,
      undoMove,
      createFolder,
      removeLocalFolder,
    }),
    [
      loaded,
      hasStore,
      entries,
      localFolders,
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
      renameFolder,
      undoMove,
      createFolder,
      removeLocalFolder,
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
