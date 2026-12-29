import {
  type AuthCodeView,
  CodeCollection,
  type CodeCollectionLike,
  type CodeTarget,
  CodeTarget_Tags,
  type DuplicateReport,
  FfiError,
  type ImportConflictDetail,
  type ImportOutcome,
  type ImportPreview,
  type ImportSessionLike,
  importDetectProtected,
  importOpenProtectedPasswords,
  importParseCsv,
  importParseProton,
  ScanOutcome,
  type ScanSummary,
} from "@zarkey/native";
import * as DocumentPicker from "expo-document-picker";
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
import { privateCodeName, separateName } from "../../lib/code-name";
import { encryptNamesEnabled } from "../../lib/encrypt-names";
import { readTextFile } from "../../lib/files";
import { describeError, loadRemote, pushRemote } from "../../lib/git-sync";
import { appPaths } from "../../lib/paths";
import { useSession } from "../../lib/session";
import { trustedFingerprints } from "../../lib/trusted-keys";
import { useVault } from "../../lib/vault";
import { readUriBytes } from "../setup/setup-files";

/** Longest the push after an import may take before it counts as not pushed. */
const PUSH_TIMEOUT_MS = 90_000;

const FILE_TYPES = [
  "text/csv",
  "text/comma-separated-values",
  "application/csv",
  "text/plain",
  "*/*",
];

export type PickResult =
  | { kind: "ok" }
  /** A password-protected file: ask for its password next. */
  | { kind: "protected" }
  | { kind: "cancelled" }
  | { kind: "failed"; text: string };

export type ImportPhase = "encrypting" | "pushing";

/** What one scanned QR code did to the collection. */
export type ScanResult = "added" | "repeat" | "invalid";

/** The codes collected so far. */
export type ScanState = {
  codes: number;
  /** Items the app cannot use (other types, unreadable secrets), left out of the codes. */
  skipped: number;
  /** The latest transfer: its QR codes scanned so far and how many it has. */
  batch: { scanned: number; size: number } | null;
};

/** A code that fits several logins and waits for a pick. */
export type ChooseRow = {
  index: number;
  issuer: string;
  account: string;
  candidates: string[];
};

/** How the codes sort out: counts and the rows to decide. */
export type CodeMatching = {
  attached: number;
  fresh: number;
  rows: ChooseRow[];
  /** Per row index: the login picked, `null` for a separate entry, absent when undecided. */
  picks: ReadonlyMap<number, string | null>;
  total: number;
};

type ImportKind = "passwords" | "codes";

/** A picked password-protected file waiting for its password (the bytes are held apart). */
export type ProtectedPending = {
  source: string;
  flow: ImportKind;
  /** The picker it came from, to pick again after File not recognised. */
  origin: ImportKind;
};

/** How opening a protected file ended. */
export type OpenResult =
  | "passwords"
  | "codes"
  | "wrong-password"
  | "unrecognised"
  | "failed";

const EMPTY_SCAN: ScanState = { codes: 0, skipped: 0, batch: null };

type ImportFlow = {
  /** Where the entries come from. */
  kind: ImportKind;
  preview: ImportPreview | null;
  report: DuplicateReport | null;
  fileName: string;
  /** The person dismissed the unlock: duplicates stay untouched. */
  unlockDismissed: boolean;
  /** Reading the duplicates failed. */
  compareFailed: boolean;
  /** Names of the conflicts that use the imported values. */
  imported: ReadonlySet<string>;
  outcome: ImportOutcome | null;
  pushFailed: boolean;
  phase: ImportPhase;
  /** Whether the picked file can still be offered for deletion. */
  fileDeletable: boolean;
  /** The picked file was password-protected. */
  fileProtected: boolean;
  deleteFailed: boolean;
  /** Open the system file picker and read the file. */
  choosePasswordFile: () => Promise<PickResult>;
  /** Codes collected from scanned QR codes or an export file. */
  scan: ScanState;
  /** Read one scanned QR code and add its codes; a repeat adds nothing. */
  addScan: (text: string) => ScanResult;
  /** Open the system file picker and read an authenticator export. */
  chooseAuthenticatorFile: () => Promise<PickResult>;
  /** The protected file waiting for its password, if any. */
  pendingFile: ProtectedPending | null;
  /** Open the pending protected file with its password. */
  openProtected: (password: string) => Promise<OpenResult>;
  /** Forget the pending protected file and its bytes. */
  discardPending: () => void;
  /** Forget the collected codes and the matching. */
  clearScan: () => void;
  /** Match the collected codes to the store; false when it failed. */
  matchCollected: () => boolean;
  matching: CodeMatching | null;
  /** Decide a row: a login, or `null` for a separate entry. */
  pickTarget: (index: number, entry: string | null) => void;
  /** Make the session for the matched codes; false when it failed. */
  buildCodesSession: () => boolean;
  /** Keep usernames out of entry names, for this import. */
  encryptNames: boolean;
  /** Change it; what was compared is dropped. */
  changeEncryptNames: (on: boolean) => void;
  /** Whether, with encrypted usernames, entries have to be read before importing. */
  needsCompare: () => boolean;
  /** Decrypt the duplicates and sort them; null when it failed. */
  resolve: () => Promise<DuplicateReport | null>;
  dismissUnlock: () => void;
  setChoice: (name: string, useImported: boolean) => void;
  setAllChoices: (useImported: boolean) => void;
  conflictDetail: (name: string) => ImportConflictDetail | undefined;
  /** Write, commit and push. */
  run: () => Promise<void>;
  deleteFile: () => boolean;
  /** Wipe the parsed rows and forget the picked file. */
  reset: () => void;
};

const ImportContext = createContext<ImportFlow | null>(null);

function withTimeout<T>(work: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("timeout")), ms);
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

function failureText(error: unknown): string {
  if (FfiError.instanceOf(error)) {
    if (error.inner.kind === "unrecognised-format") {
      return "No known header row";
    }
    if (error.inner.kind === "encrypted-export") {
      return "Export without a password";
    }
  }
  return "The file could not be read";
}

function authenticatorFailureText(error: unknown): string {
  if (FfiError.instanceOf(error)) {
    if (error.inner.kind === "unrecognised-format") {
      return "Not a supported export";
    }
    if (error.inner.kind === "encrypted-export") {
      return "Export without a password";
    }
  }
  return "The file could not be read";
}

/** State of one import, shared by the screens under /import. Wipes the rows when it goes. */
export function ImportProvider({ children }: { children: ReactNode }) {
  const session = useSession();
  const vault = useVault();
  const sessionRef = useRef(session);
  sessionRef.current = session;
  const reload = vault.reload;
  const parsed = useRef<ImportSessionLike | null>(null);
  const fileUri = useRef<string | null>(null);
  const running = useRef(false);
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [report, setReport] = useState<DuplicateReport | null>(null);
  const [fileName, setFileName] = useState("");
  const [unlockDismissed, setUnlockDismissed] = useState(false);
  const [compareFailed, setCompareFailed] = useState(false);
  const [imported, setImported] = useState<ReadonlySet<string>>(new Set());
  const [outcome, setOutcome] = useState<ImportOutcome | null>(null);
  const [pushFailed, setPushFailed] = useState(false);
  const [phase, setPhase] = useState<ImportPhase>("encrypting");
  const [fileDeletable, setFileDeletable] = useState(false);
  const [fileProtected, setFileProtected] = useState(false);
  const [deleteFailed, setDeleteFailed] = useState(false);
  const [kind, setKind] = useState<ImportKind>("passwords");
  const [encryptNames, setEncryptNames] = useState(false);
  const [scan, setScan] = useState<ScanState>(EMPTY_SCAN);
  const [targets, setTargets] = useState<CodeTarget[] | null>(null);
  const [picks, setPicks] = useState<ReadonlyMap<number, string | null>>(
    new Map(),
  );
  // The scanned codes and their secrets stay in Rust; the app lists issuer and account only.
  const collection = useRef<CodeCollectionLike | null>(null);
  const codeViews = useRef<AuthCodeView[]>([]);
  const protectedBytes = useRef<ArrayBuffer | null>(null);
  const protectedRef = useRef<ProtectedPending | null>(null);
  const [pendingFile, setPendingFile] = useState<ProtectedPending | null>(null);
  const entryPaths = vault.entries;

  const discardPending = useCallback(() => {
    protectedBytes.current = null;
    protectedRef.current = null;
    setPendingFile(null);
  }, []);

  // The session and what was worked out from it; the collected codes stay.
  const clearSession = useCallback(() => {
    parsed.current?.wipe();
    parsed.current = null;
    running.current = false;
    setPreview(null);
    setReport(null);
    setUnlockDismissed(false);
    setCompareFailed(false);
    setImported(new Set());
    setOutcome(null);
    setPushFailed(false);
    setPhase("encrypting");
  }, []);

  /** Take a new session, starting from the choice in Security. */
  const adoptSession = useCallback((next: ImportSessionLike) => {
    const on = encryptNamesEnabled();
    next.setEncryptNames(on);
    parsed.current = next;
    setEncryptNames(on);
    setPreview(next.preview());
  }, []);

  const clearScan = useCallback(() => {
    collection.current?.wipe();
    collection.current = null;
    codeViews.current = [];
    setScan(EMPTY_SCAN);
    setTargets(null);
    setPicks(new Map());
  }, []);

  const reset = useCallback(() => {
    clearSession();
    clearScan();
    discardPending();
    fileUri.current = null;
    setFileName("");
    setFileDeletable(false);
    setFileProtected(false);
    setDeleteFailed(false);
    setKind("passwords");
  }, [clearSession, clearScan, discardPending]);

  // Nothing parsed or scanned outlives the flow.
  useEffect(
    () => () => {
      parsed.current?.wipe();
      parsed.current = null;
      protectedBytes.current = null;
      protectedRef.current = null;
      collection.current?.wipe();
      collection.current = null;
    },
    [],
  );

  /** Show what a scan or an export file did to the collection; a repeat adds nothing. */
  const show = useCallback((result: ScanSummary): ScanResult => {
    if (result.outcome === ScanOutcome.Repeat) return "repeat";
    if (result.outcome === ScanOutcome.Invalid) return "invalid";
    setScan({
      codes: result.state.codes,
      skipped: result.state.skipped,
      batch: result.state.batch ?? null,
    });
    return "added";
  }, []);

  const addScan = useCallback(
    (text: string): ScanResult => {
      const target = collection.current ?? new CodeCollection();
      collection.current = target;
      try {
        return show(
          target.add(new TextEncoder().encode(text).buffer as ArrayBuffer),
        );
      } catch {
        return "invalid";
      }
    },
    [show],
  );

  /** Start a new collection from `fresh` after an export file, once it held codes. */
  const adopt = useCallback(
    (fresh: CodeCollectionLike, result: ScanSummary): boolean => {
      if (show(result) !== "added") {
        fresh.wipe();
        return false;
      }
      collection.current = fresh;
      return true;
    },
    [show],
  );

  /** Start over with a protected file: its bytes wait in memory for the password. */
  const holdProtected = useCallback(
    (
      file: { source: string; flow: string },
      bytes: ArrayBuffer,
      asset: DocumentPicker.DocumentPickerAsset,
      origin: ImportKind,
    ) => {
      reset();
      const info: ProtectedPending = {
        source: file.source,
        flow: file.flow === "codes" ? "codes" : "passwords",
        origin,
      };
      protectedBytes.current = bytes;
      protectedRef.current = info;
      setPendingFile(info);
      fileUri.current = asset.uri;
      setFileName(asset.name);
      setFileDeletable(asset.uri.startsWith("content://"));
      setFileProtected(true);
    },
    [reset],
  );

  const openProtected = useCallback(
    async (password: string): Promise<OpenResult> => {
      const bytes = protectedBytes.current;
      const info = protectedRef.current;
      if (!bytes || !info) return "failed";
      const fresh = new CodeCollection();
      try {
        if (info.flow === "passwords") {
          const next = await importOpenProtectedPasswords(
            appPaths.store,
            bytes,
            password,
          );
          clearSession();
          clearScan();
          adoptSession(next);
          setKind("passwords");
          discardPending();
          return "passwords";
        }
        const result = await fresh.addProtected(bytes, password);
        clearSession();
        clearScan();
        if (!adopt(fresh, result)) return "unrecognised";
        setKind("codes");
        discardPending();
        return "codes";
      } catch (error) {
        fresh.wipe();
        if (FfiError.instanceOf(error)) {
          if (error.inner.kind === "wrong-file-password") {
            return "wrong-password";
          }
          if (error.inner.kind === "unrecognised-format") {
            return "unrecognised";
          }
        }
        return "failed";
      }
    },
    [clearSession, clearScan, adopt, discardPending, adoptSession],
  );

  const chooseAuthenticatorFile = useCallback(async (): Promise<PickResult> => {
    let picked: DocumentPicker.DocumentPickerResult;
    try {
      picked = await DocumentPicker.getDocumentAsync({
        type: ["*/*"],
        copyToCacheDirectory: false,
      });
    } catch {
      return { kind: "failed", text: "The file could not be read" };
    }
    const asset = picked.canceled ? undefined : picked.assets[0];
    if (!asset) return { kind: "cancelled" };
    try {
      const bytes = await readUriBytes(asset.uri);
      const protectedFile = importDetectProtected(bytes);
      if (protectedFile) {
        holdProtected(protectedFile, bytes, asset, "codes");
        return { kind: "protected" };
      }
      const fresh = new CodeCollection();
      let result: ScanSummary;
      try {
        result = fresh.add(bytes);
      } catch (error) {
        fresh.wipe();
        throw error;
      }
      reset();
      if (!adopt(fresh, result)) {
        return { kind: "failed", text: "No codes in the file" };
      }
      setKind("codes");
      fileUri.current = asset.uri;
      setFileName(asset.name);
      setFileDeletable(asset.uri.startsWith("content://"));
      return { kind: "ok" };
    } catch (error) {
      return { kind: "failed", text: authenticatorFailureText(error) };
    }
  }, [adopt, reset, holdProtected]);

  const matchCollected = useCallback((): boolean => {
    const current = collection.current;
    if (!current) return false;
    try {
      setTargets(current.matchStore(appPaths.store));
      codeViews.current = current.codes();
      setPicks(new Map());
      return true;
    } catch {
      return false;
    }
  }, []);

  const pickTarget = useCallback((index: number, entry: string | null) => {
    setPicks((before) => new Map(before).set(index, entry));
  }, []);

  const matching = useMemo<CodeMatching | null>(() => {
    if (!targets) return null;
    let attached = 0;
    let fresh = 0;
    const rows: ChooseRow[] = [];
    targets.forEach((target, index) => {
      const code = codeViews.current[index];
      if (target.tag === CodeTarget_Tags.Attach) attached += 1;
      else if (target.tag === CodeTarget_Tags.NewEntry) fresh += 1;
      else if (code) {
        rows.push({
          index,
          issuer: code.issuer,
          account: code.account,
          candidates: target.inner.candidates,
        });
      }
    });
    for (const row of rows) {
      if (!picks.has(row.index)) continue;
      if (picks.get(row.index) === null) fresh += 1;
      else attached += 1;
    }
    return { attached, fresh, rows, picks, total: targets.length };
  }, [targets, picks]);

  const buildCodesSession = useCallback((): boolean => {
    const current = collection.current;
    if (!targets || !current) return false;
    const hidden = encryptNamesEnabled();
    const taken = new Set(entryPaths.map((e) => e.path.toLowerCase()));
    // With encrypted usernames every new entry is named here, so the core's names are not held.
    for (const target of targets) {
      if (!hidden && target.tag === CodeTarget_Tags.NewEntry) {
        taken.add(target.inner.entry.toLowerCase());
      }
    }
    const entries: string[] = [];
    for (const [index, target] of targets.entries()) {
      const code = codeViews.current[index];
      if (!code) return false;
      const pick = picks.get(index);
      const separate =
        target.tag === CodeTarget_Tags.Choose &&
        (pick === undefined || pick === null);
      let entry: string;
      if (hidden && (separate || target.tag === CodeTarget_Tags.NewEntry)) {
        entry = privateCodeName(code.issuer, code.account, [...taken]);
        taken.add(entry.toLowerCase());
      } else if (separate) {
        const base = separateName(code.issuer, code.account);
        entry = base;
        for (let n = 2; taken.has(entry.toLowerCase()); n += 1) {
          entry = `${base}-${n}`;
        }
        taken.add(entry.toLowerCase());
      } else if (target.tag === CodeTarget_Tags.Choose) {
        if (!pick) return false;
        entry = pick;
      } else entry = target.inner.entry;
      entries.push(entry);
    }
    try {
      const next = current.session(appPaths.store, entries);
      clearSession();
      adoptSession(next);
      setKind("codes");
      return true;
    } catch {
      return false;
    }
  }, [targets, picks, entryPaths, clearSession, adoptSession]);

  const choosePasswordFile = useCallback(async (): Promise<PickResult> => {
    let picked: DocumentPicker.DocumentPickerResult;
    try {
      // The original is read in place: no copy of the passwords is left in the app's cache.
      picked = await DocumentPicker.getDocumentAsync({
        type: FILE_TYPES,
        copyToCacheDirectory: false,
      });
    } catch {
      return { kind: "failed", text: "The file could not be read" };
    }
    const asset = picked.canceled ? undefined : picked.assets[0];
    if (!asset) return { kind: "cancelled" };
    try {
      const bytes = await readUriBytes(asset.uri);
      const protectedFile = importDetectProtected(bytes);
      if (protectedFile) {
        holdProtected(protectedFile, bytes, asset, "passwords");
        return { kind: "protected" };
      }
      let next: ImportSessionLike;
      try {
        next = importParseCsv(appPaths.store, bytes);
      } catch (error) {
        // A plain Proton Pass export (zip or json) is not CSV; try it before giving up.
        if (
          !FfiError.instanceOf(error) ||
          error.inner.kind !== "unrecognised-format"
        ) {
          throw error;
        }
        try {
          next = importParseProton(appPaths.store, bytes);
        } catch {
          throw error;
        }
      }
      reset();
      adoptSession(next);
      fileUri.current = asset.uri;
      setFileName(asset.name);
      setFileDeletable(asset.uri.startsWith("content://"));
      return { kind: "ok" };
    } catch (error) {
      return { kind: "failed", text: failureText(error) };
    }
  }, [reset, holdProtected, adoptSession]);

  const changeEncryptNames = useCallback((on: boolean) => {
    const current = parsed.current;
    if (!current) return;
    current.setEncryptNames(on);
    setEncryptNames(on);
    setReport(null);
    setImported(new Set());
    setUnlockDismissed(false);
    setCompareFailed(false);
    setPreview(current.preview());
  }, []);

  const needsCompare = useCallback(
    () => parsed.current?.needsCompare() ?? false,
    [],
  );

  const resolve = useCallback(async (): Promise<DuplicateReport | null> => {
    const current = parsed.current;
    const live = sessionRef.current;
    const passphrase = live.getPassphrase();
    if (!current || passphrase === null) return null;
    setCompareFailed(false);
    try {
      const keys = await live.readSecretKeys();
      const result = await current.resolveDuplicates(
        appPaths.store,
        keys,
        passphrase,
      );
      setReport(result);
      setImported(new Set());
      // With encrypted usernames the counts are known only now.
      setPreview(current.preview());
      return result;
    } catch {
      setCompareFailed(true);
      return null;
    }
  }, []);

  const dismissUnlock = useCallback(() => setUnlockDismissed(true), []);

  const setChoice = useCallback((name: string, useImported: boolean) => {
    parsed.current?.setConflict(name, useImported);
    setImported((before) => {
      const next = new Set(before);
      if (useImported) next.add(name);
      else next.delete(name);
      return next;
    });
  }, []);

  const setAllChoices = useCallback(
    (useImported: boolean) => {
      parsed.current?.setAllConflicts(useImported);
      setImported(
        useImported
          ? new Set((report?.conflicts ?? []).map((c) => c.name))
          : new Set(),
      );
    },
    [report],
  );

  const conflictDetail = useCallback(
    (name: string) => parsed.current?.conflictDetail(name),
    [],
  );

  const run = useCallback(async () => {
    const current = parsed.current;
    if (!current || running.current) return;
    running.current = true;
    setPhase("encrypting");
    setPushFailed(false);
    let result: ImportOutcome;
    try {
      const ownPublicKey = await readTextFile(appPaths.phonePublicKey);
      result = await current.apply(
        appPaths.store,
        ownPublicKey,
        trustedFingerprints(),
      );
    } catch (error) {
      running.current = false;
      throw new Error(describeError(error));
    }
    setOutcome(result);
    if (result.written > 0) {
      setPhase("pushing");
      try {
        const remote = await loadRemote();
        // A store without a remote has nothing to push.
        if (remote) {
          await withTimeout(
            pushRemote(remote, result.commitMessage),
            PUSH_TIMEOUT_MS,
          );
        }
      } catch {
        // The commit stays local; the normal sync pushes it later.
        setPushFailed(true);
      }
    }
    reload();
    running.current = false;
  }, [reload]);

  const deleteFile = useCallback((): boolean => {
    const uri = fileUri.current;
    if (!uri) return false;
    try {
      new File(uri).delete();
      fileUri.current = null;
      setFileDeletable(false);
      return true;
    } catch {
      setDeleteFailed(true);
      return false;
    }
  }, []);

  const value = useMemo<ImportFlow>(
    () => ({
      kind,
      preview,
      report,
      fileName,
      unlockDismissed,
      compareFailed,
      imported,
      outcome,
      pushFailed,
      phase,
      fileDeletable,
      fileProtected,
      deleteFailed,
      choosePasswordFile,
      scan,
      addScan,
      chooseAuthenticatorFile,
      pendingFile,
      openProtected,
      discardPending,
      clearScan,
      matchCollected,
      matching,
      pickTarget,
      buildCodesSession,
      encryptNames,
      changeEncryptNames,
      needsCompare,
      resolve,
      dismissUnlock,
      setChoice,
      setAllChoices,
      conflictDetail,
      run,
      deleteFile,
      reset,
    }),
    [
      pendingFile,
      openProtected,
      discardPending,
      kind,
      scan,
      addScan,
      chooseAuthenticatorFile,
      clearScan,
      matchCollected,
      matching,
      pickTarget,
      buildCodesSession,
      preview,
      report,
      fileName,
      unlockDismissed,
      compareFailed,
      imported,
      outcome,
      pushFailed,
      phase,
      fileDeletable,
      fileProtected,
      deleteFailed,
      choosePasswordFile,
      encryptNames,
      changeEncryptNames,
      needsCompare,
      resolve,
      dismissUnlock,
      setChoice,
      setAllChoices,
      conflictDetail,
      run,
      deleteFile,
      reset,
    ],
  );

  return (
    <ImportContext.Provider value={value}>{children}</ImportContext.Provider>
  );
}

export function useImport(): ImportFlow {
  const flow = useContext(ImportContext);
  if (!flow) throw new Error("useImport needs an ImportProvider");
  return flow;
}
