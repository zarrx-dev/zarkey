import {
  commitAndPushBranch,
  createStore,
  currentBranch,
  generateKey,
  type ImportedKey,
  importSecretKeyBytes,
  importUnprotectedKey,
  inspectKeyFile,
  isEmptyClone,
  KeyFileKind_Tags,
  type RecipientInput,
  reprotectKey,
  unwrapKeyFile,
} from "@zarkey/native";
import * as Device from "expo-device";
import * as DocumentPicker from "expo-document-picker";
import {
  Redirect,
  useFocusEffect,
  useLocalSearchParams,
  useRouter,
} from "expo-router";
import { useCallback, useRef, useState } from "react";
import { BackHandler } from "react-native";
import { Button } from "../../components/button";
import { CodeBlock } from "../../components/code-block";
import { Dialog } from "../../components/dialog";
import { Group } from "../../components/group";
import { Result } from "../../components/result";
import { Segmented } from "../../components/segmented";
import { SwitchRow } from "../../components/switch-row";
import { TextField } from "../../components/text-field";
import { directoryExists, fileExists, textToBytes } from "../../lib/files";
import { describeError, loadRemote, remoteAuth } from "../../lib/git-sync";
import { listOtherKeys, saveOtherKey } from "../../lib/other-keys";
import { appPaths } from "../../lib/paths";
import { repairPhonePublicKey } from "../../lib/phone-public-key";
import { useSession } from "../../lib/session";
import { useSettings } from "../../lib/settings";
import { addTrusted, ensureTrustedSeeded } from "../../lib/trusted-keys";
import { unlockTexts } from "../../lib/unlock-method-logic";
import { useUnlockMethod } from "../../lib/use-unlock-method";
import { useVault } from "../../lib/vault";
import { groupFingerprint } from "../settings/format";
import { type PhoneKey, readPhoneKey } from "../settings/keys-data";
import { UnlockGate } from "../vault/unlock-gate";
import { cloneInto, freshIncomingStore, takeClonedStore } from "./clone-store";
import { removeStoreAndRemote } from "./remove-store";
import {
  readTextIfPresent,
  readUriBytes,
  removeIfPresent,
  writeRemote,
  writeTextFile,
} from "./setup-files";
import { parseMode, withBranchFallback } from "./setup-flow";
import { FormStack, SetupFrame } from "./setup-frame";
import {
  isMissingBranch,
  isUnsupportedKeyProtection,
  isWrongPassphrase,
  MIN_PASSPHRASE,
  savePhoneKeys,
  shortPassphraseError,
  storeIncludes,
} from "./setup-logic";

type View =
  | "existing"
  | "create"
  | "import"
  | "backup"
  | "key-pass"
  | "set-pass"
  | "fingerprint"
  | "working"
  | "created";

type NewKey = { fingerprint: string; publicKey: string };

/** The key as the wizard checked it, with the passphrase it will be kept under. */
type CheckedKey = { key: ImportedKey; passphrase: string };

const NOT_A_KEY = "Not a key file";
const ALREADY_HERE = "Already on this phone";

/** True when this phone already holds the key: its own key or one imported before. */
function holdsKey(fingerprint: string): boolean {
  const wanted = fingerprint.toUpperCase();
  return (
    readPhoneKey()?.fingerprint.toUpperCase() === wanted ||
    listOtherKeys().some((key) => key.fingerprint.toUpperCase() === wanted)
  );
}

/**
 * True when the saved phone secret key is known to be this one. It is read itself, as the
 * public key file may be missing or belong to another key.
 */
async function isSavedSecretKey(fingerprint: string): Promise<boolean> {
  try {
    const text = readTextIfPresent(appPaths.phoneSecretKey);
    if (text === null) return false;
    const kind = await inspectKeyFile(textToBytes(text));
    return (
      kind.tag === KeyFileKind_Tags.SecretKey &&
      kind.inner.fingerprint.toUpperCase() === fingerprint.toUpperCase()
    );
  } catch {
    return false;
  }
}

/** A clone of a remote that had no branch yet: there is no store in it. */
function isUnfilledClone(): boolean {
  // The .gpg-id check comes first: a store made here is never taken for one.
  return (
    !fileExists(`${appPaths.store}/.gpg-id`) && isEmptyClone(appPaths.store)
  );
}

/** Puts a key file back as it was before; null means there was none. */
function restoreFile(path: string, text: string | null): void {
  if (text === null) removeIfPresent(path);
  else writeTextFile(path, text);
}

/**
 * Create or import this phone's key (design 05), or with `other=1` import another key besides
 * it (design 2026-12-05-14), which needs the phone passphrase first.
 */
export function PhoneKeyScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ mode?: string; other?: string }>();
  if (params.other === "1") {
    return (
      <UnlockGate onBack={() => router.back()}>
        <PhoneKeyFlow />
      </UnlockGate>
    );
  }
  const mode = parseMode(params.mode);
  if (mode === null || mode === "add") return <Redirect href="/" />;
  return <PhoneKeyFlow />;
}

function PhoneKeyFlow() {
  const router = useRouter();
  const session = useSession();
  // "none": no switch, no step for it, and nothing is remembered.
  const method = useUnlockMethod();
  const texts = unlockTexts(method);
  const params = useLocalSearchParams<{
    mode?: string;
    start?: string;
    other?: string;
  }>();
  const otherMode = params.other === "1";
  const mode = parseMode(params.mode);
  const { reload } = useVault();
  const { refreshRemote } = useSettings();

  // The phone key that was already there; it is never replaced without asking.
  const [existing] = useState<PhoneKey | null>(() => {
    // Also repairs the public key file, before it is read here.
    const readable = repairPhonePublicKey();
    return !otherMode && readable ? readPhoneKey() : null;
  });
  const [view, setViewState] = useState<View>(() => {
    if (params.start === "import") return "import";
    return existing ? "existing" : "create";
  });
  /** What is waiting for the phone key to be replaced. */
  const [replaceFor, setReplaceFor] = useState<"create" | "import" | null>(
    null,
  );
  const [name, setName] = useState(
    `Zarkey on ${Device.modelName ?? "this phone"}`,
  );
  const [email, setEmail] = useState("");
  const [pass, setPass] = useState("");
  const [repeat, setRepeat] = useState("");
  const [showPass, setShowPass] = useState(false);
  const [remember, setRemember] = useState(true);

  // Import wizard, step 1.
  const [source, setSource] = useState(0);
  const [fileName, setFileName] = useState("");
  const [fileBytes, setFileBytes] = useState<ArrayBuffer | null>(null);
  const [pasted, setPasted] = useState("");
  const [sourceError, setSourceError] = useState<string | undefined>();
  // Step 2, only for a file wrapped with a backup code.
  const [wrappedBytes, setWrappedBytes] = useState<ArrayBuffer | null>(null);
  const [backupCode, setBackupCode] = useState("");
  const [backupError, setBackupError] = useState<string | undefined>();
  // Step 3, by what the key file holds.
  const [keyBytes, setKeyBytes] = useState<ArrayBuffer | null>(null);
  const [keyIsProtected, setKeyIsProtected] = useState(true);
  const [keyPass, setKeyPass] = useState("");
  const [keyPassError, setKeyPassError] = useState<string | undefined>();
  const [newPass, setNewPass] = useState("");
  const [confirmPass, setConfirmPass] = useState("");
  const [noPassOpen, setNoPassOpen] = useState(false);
  // Step 4.
  const [checked, setChecked] = useState<CheckedKey | null>(null);

  const [importing, setImporting] = useState(params.start === "import");
  const [created, setCreated] = useState<NewKey | null>(null);
  const [busy, setBusy] = useState(false);
  const [checking, setChecking] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);

  const mismatch = repeat.length > 0 && pass !== repeat;
  const canCreate =
    name.trim().length > 0 && pass.length >= MIN_PASSPHRASE && pass === repeat;
  const hasKey =
    source === 0
      ? fileBytes !== null && fileBytes.byteLength > 0
      : pasted.trim().length > 0;
  const newMismatch = confirmPass.length > 0 && newPass !== confirmPass;
  const canSetPass =
    newPass.length >= MIN_PASSPHRASE && newPass === confirmPass;

  const go = (next: View) => {
    setShowPass(false);
    setViewState(next);
  };

  /** Forgets the backup code, the passphrases and the key bytes held by the wizard. */
  const clearSecrets = () => {
    setBackupCode("");
    setBackupError(undefined);
    setWrappedBytes(null);
    setKeyBytes(null);
    setKeyPass("");
    setKeyPassError(undefined);
    setNewPass("");
    setConfirmPass("");
    setChecked(null);
    setNoPassOpen(false);
  };

  /** Saves the key, unlocks the session with its passphrase and remembers it when asked to. */
  const finishKey = async (
    secretKey: string,
    publicKey: string,
    fingerprint: string,
    passphrase: string,
  ) => {
    const oldSecret = readTextIfPresent(appPaths.phoneSecretKey);
    const oldPublic = readTextIfPresent(appPaths.phonePublicKey);
    try {
      savePhoneKeys(secretKey, publicKey);
      const result = await session.unlockWithPassphrase(passphrase);
      if (result !== "ok") throw new Error("The key could not be unlocked");
    } catch (error) {
      restoreFile(appPaths.phoneSecretKey, oldSecret);
      restoreFile(appPaths.phonePublicKey, oldPublic);
      throw error;
    }
    // The passphrase remembered for the old key must not be offered for the new one.
    if (oldSecret !== null) {
      try {
        await session.forgetPassphrase();
      } catch {
        // A stale copy only fails to unlock; the passphrase can still be typed.
      }
    }
    if (remember && method !== "none") {
      try {
        await session.rememberPassphrase();
      } catch {
        // The passphrase still works; it can be turned on later.
      }
    }
    setCreated({ fingerprint, publicKey });
    setViewState("created");
  };

  /** A new key is never the saved one, so any saved key is asked about first. */
  const confirmCreate = () => {
    if (!canCreate) return;
    if (fileExists(appPaths.phoneSecretKey)) {
      setReplaceFor("create");
      return;
    }
    void create();
  };

  const create = async () => {
    if (!canCreate) return;
    setImporting(false);
    setViewState("working");
    try {
      const mail = email.trim();
      const userId = mail ? `${name.trim()} <${mail}>` : name.trim();
      const key = await generateKey(userId, pass);
      await finishKey(key.secretKey, key.publicKey, key.fingerprint, pass);
    } catch (error) {
      setFailure(describeError(error));
      setViewState("create");
    }
  };

  /**
   * Adds the key as an other key: protected by the phone passphrase in place of its own, so
   * one unlock opens every key. The key's own passphrase is checked on the way and not kept.
   */
  const addOtherKey = async (bytes: ArrayBuffer, currentPass: string) => {
    const phonePass = session.getPassphrase();
    if (phonePass === null) throw new Error("Locked");
    const key = await reprotectKey(bytes, currentPass, phonePass);
    saveOtherKey(
      {
        fingerprint: key.fingerprint,
        userId: key.userIds[0] ?? "",
        importedAt: Date.now(),
        publicKey: key.publicKey,
      },
      key.secretKey,
    );
    clearSecrets();
    setImporting(true);
    setCreated({ fingerprint: key.fingerprint, publicKey: key.publicKey });
    go("created");
  };

  /** Step 1 failed or the file is not a key: back to the first step with the message. */
  const backToSource = (message: string) => {
    clearSecrets();
    setSourceError(message);
    go("import");
  };

  /** Looks at the bytes without a password and goes to the step the file needs. */
  const routeKeyFile = async (bytes: ArrayBuffer, inner: boolean) => {
    const kind = await inspectKeyFile(bytes);
    if (kind.tag === KeyFileKind_Tags.SecretKey) {
      if (otherMode) {
        if (holdsKey(kind.inner.fingerprint)) {
          backToSource(ALREADY_HERE);
          return;
        }
        // An open key needs no passphrase of its own: it takes the phone's.
        if (!kind.inner.protected) {
          await addOtherKey(bytes, "");
          return;
        }
      }
      setKeyBytes(bytes);
      setKeyIsProtected(kind.inner.protected);
      setKeyPass("");
      setNewPass("");
      setConfirmPass("");
      go(kind.inner.protected ? "key-pass" : "set-pass");
      return;
    }
    if (kind.tag === KeyFileKind_Tags.Wrapped && !inner) {
      setWrappedBytes(bytes);
      setBackupCode("");
      go("backup");
      return;
    }
    backToSource(NOT_A_KEY);
  };

  const pickFile = async () => {
    setSourceError(undefined);
    try {
      const picked = await DocumentPicker.getDocumentAsync({
        type: "*/*",
        copyToCacheDirectory: true,
      });
      const asset = picked.canceled ? undefined : picked.assets[0];
      if (!asset) return;
      try {
        const bytes = await readUriBytes(asset.uri);
        setFileBytes(bytes);
        setFileName(asset.name);
        try {
          const kind = await inspectKeyFile(bytes);
          if (kind.tag === KeyFileKind_Tags.NotAKey) setSourceError(NOT_A_KEY);
          else if (
            otherMode &&
            kind.tag === KeyFileKind_Tags.SecretKey &&
            holdsKey(kind.inner.fingerprint)
          ) {
            setSourceError(ALREADY_HERE);
          }
        } catch (error) {
          setSourceError(describeError(error));
        }
      } finally {
        removeIfPresent(asset.uri.replace(/^file:\/\//, ""));
      }
    } catch {
      setSourceError("Could not read the file");
    }
  };

  const clearFile = () => {
    setFileName("");
    setFileBytes(null);
    setSourceError(undefined);
  };

  const nextFromSource = async () => {
    if (!hasKey || checking) return;
    const bytes = source === 0 ? fileBytes : textToBytes(pasted.trim());
    if (!bytes) return;
    setSourceError(undefined);
    setChecking(true);
    try {
      await routeKeyFile(bytes, false);
    } catch (error) {
      setSourceError(describeError(error));
    } finally {
      setChecking(false);
    }
  };

  const nextFromBackup = async () => {
    if (!backupCode || !wrappedBytes || checking) return;
    setBackupError(undefined);
    setChecking(true);
    try {
      const inner = await unwrapKeyFile(wrappedBytes, backupCode);
      await routeKeyFile(inner, true);
    } catch (error) {
      setBackupError(
        isWrongPassphrase(error) ? "Wrong backup code" : describeError(error),
      );
    } finally {
      setChecking(false);
    }
  };

  const nextFromKeyPass = async () => {
    if (!keyPass || !keyBytes || checking) return;
    setKeyPassError(undefined);
    setChecking(true);
    try {
      if (otherMode) {
        await addOtherKey(keyBytes, keyPass);
        return;
      }
      const key = await importSecretKeyBytes(keyBytes, keyPass);
      await afterKeyCheck({ key, passphrase: keyPass });
    } catch (error) {
      if (isWrongPassphrase(error)) setKeyPassError("Wrong passphrase");
      else if (isUnsupportedKeyProtection(error)) {
        setKeyPassError(describeError(error));
      } else setFailure(describeError(error));
    } finally {
      setChecking(false);
    }
  };

  /** Keeps the key under a new passphrase, or with none when `withPassphrase` is false. */
  const nextFromSetPass = async (withPassphrase: boolean) => {
    if (!keyBytes || checking) return;
    if (withPassphrase && !canSetPass) return;
    setChecking(true);
    try {
      const key = await importUnprotectedKey(
        keyBytes,
        withPassphrase ? newPass : undefined,
      );
      await afterKeyCheck({ key, passphrase: withPassphrase ? newPass : "" });
    } catch (error) {
      setFailure(describeError(error));
    } finally {
      setChecking(false);
    }
  };

  const importKey = async (next: CheckedKey) => {
    setImporting(true);
    setViewState("working");
    try {
      const { key, passphrase } = next;
      await finishKey(
        key.secretKey,
        key.publicKey,
        key.fingerprint,
        passphrase,
      );
      clearSecrets();
    } catch (error) {
      setFailure(describeError(error));
      // Back to the step the import was started from.
      if (method !== "none") setViewState("fingerprint");
      else setViewState(keyIsProtected ? "key-pass" : "set-pass");
    }
  };

  /** Asks first when the checked key would take the place of a different phone key. */
  const askThenImport = async (next: CheckedKey) => {
    setChecking(true);
    const ask =
      fileExists(appPaths.phoneSecretKey) &&
      !(await isSavedSecretKey(next.key.fingerprint));
    setChecking(false);
    if (ask) setReplaceFor("import");
    else await importKey(next);
  };

  /** The fingerprint or screen lock step follows; with neither it is skipped. */
  const afterKeyCheck = async (next: CheckedKey) => {
    setChecked(next);
    if (method === "none") await askThenImport(next);
    else go("fingerprint");
  };

  const confirmImport = async () => {
    if (!checked || checking) return;
    await askThenImport(checked);
  };

  /** One step back, clearing what the left step held; false when the screen should just go back. */
  const goBack = (): boolean => {
    // Leaving would let another clone delete the folder a running repair works in.
    if (busy) return true;
    switch (view) {
      case "backup":
        clearSecrets();
        go("import");
        return true;
      case "key-pass":
      case "set-pass":
        setKeyBytes(null);
        setKeyPass("");
        setKeyPassError(undefined);
        setNewPass("");
        setConfirmPass("");
        setChecked(null);
        go(wrappedBytes ? "backup" : "import");
        return true;
      case "fingerprint":
        setChecked(null);
        go(keyIsProtected ? "key-pass" : "set-pass");
        return true;
      case "working":
        return true;
      default:
        if (router.canGoBack()) return false;
        // Setup opened straight here: the store choice is the way out.
        router.replace("/setup/store");
        return true;
    }
  };

  /** The back button of the views that leave the screen. */
  const leave = () => {
    if (!goBack()) router.back();
  };

  // The Android back gesture follows the chevron.
  const goBackRef = useRef(goBack);
  goBackRef.current = goBack;
  useFocusEffect(
    useCallback(() => {
      const subscription = BackHandler.addEventListener(
        "hardwareBackPress",
        () => goBackRef.current(),
      );
      return () => subscription.remove();
    }, []),
  );

  /** Continues setup with a store taken from the remote. */
  const joinStore = (publicKey: string) => {
    router.replace(
      storeIncludes(publicKey) ? "/setup/done?kind=added" : "/setup/add-phone",
    );
  };

  /**
   * The remote was empty when it was cloned. It is cloned again, as it may hold a store by
   * now, and a store made here counts only once it has been pushed.
   */
  const createInClone = async (recipient: RecipientInput) => {
    const remote = await loadRemote();
    if (!remote) {
      await createStore(appPaths.store, [recipient], true);
      ensureTrustedSeeded();
      // The list may have been seeded from the empty clone, without this phone.
      addTrusted(recipient.fingerprint);
      reload();
      router.replace("/setup/done?kind=created");
      return;
    }
    const auth = await remoteAuth(remote);
    /** The saved branch may be stale, which would fail every later sync. */
    const dropBranch = () => writeRemote({ ...remote, branch: undefined });
    const incoming = freshIncomingStore();
    try {
      const result = await withBranchFallback(
        currentBranch(appPaths.store),
        (branch) => cloneInto(incoming, remote.url ?? "", auth, branch),
        isMissingBranch,
      );
      switch (result) {
        case "no-store":
          setFailure("This repository is not empty");
          setBusy(false);
          return;
        case "choose-branch":
          router.replace("/setup/remote?mode=clone");
          return;
        case "cloned":
          takeClonedStore(incoming);
          dropBranch();
          reload();
          joinStore(recipient.publicKey);
          return;
        case "empty":
          await createStore(incoming, [recipient], true);
          await commitAndPushBranch(incoming, "Create store", auth, undefined);
          takeClonedStore(incoming);
          dropBranch();
          reload();
          router.replace("/setup/done?kind=created");
          return;
      }
    } catch (error) {
      removeIfPresent(incoming);
      throw error;
    }
  };

  const proceed = async (key: NewKey) => {
    if (busy) return;
    if (otherMode) {
      router.back();
      return;
    }
    const recipient: RecipientInput = {
      fingerprint: key.fingerprint,
      publicKey: key.publicKey,
    };
    setBusy(true);
    try {
      if (mode === "clone") {
        if (isUnfilledClone()) {
          await createInClone(recipient);
          return;
        }
        joinStore(key.publicKey);
        return;
      }
      // A new store does not keep the remote of an empty clone; it holds nothing to lose.
      if (isUnfilledClone()) {
        removeStoreAndRemote();
        refreshRemote();
      }
      const alreadyThere =
        directoryExists(appPaths.store) && storeIncludes(key.publicKey);
      if (!alreadyThere) {
        await createStore(appPaths.store, [recipient], mode === "new");
      }
      ensureTrustedSeeded();
      reload();
      router.replace(
        mode === "new" ? "/setup/remote?mode=new" : "/setup/done?kind=created",
      );
    } catch (error) {
      setFailure(describeError(error));
      setBusy(false);
    }
  };

  const replace = () => {
    const waiting = replaceFor;
    setReplaceFor(null);
    if (waiting === "create") void create();
    else if (waiting === "import" && checked) void importKey(checked);
  };

  const dialog = (
    <>
      <Dialog
        visible={failure !== null}
        onClose={() => setFailure(null)}
        icon="alert"
        title={failure ?? ""}
        actions={
          <Button
            variant="text"
            label="Close"
            onPress={() => setFailure(null)}
          />
        }
      />
      <Dialog
        visible={replaceFor !== null}
        onClose={() => setReplaceFor(null)}
        title="Replace this phone's key?"
        actions={
          <>
            <Button
              variant="text"
              label="Cancel"
              onPress={() => setReplaceFor(null)}
            />
            <Button variant="danger" label="Replace" onPress={replace} />
          </>
        }
      />
    </>
  );

  const eye = (label: string) => ({
    icon: showPass ? ("eye-off" as const) : ("eye" as const),
    label: showPass ? `Hide ${label}` : `Show ${label}`,
    onPress: () => setShowPass((shown) => !shown),
  });

  if (view === "working") {
    return (
      <SetupFrame
        key="working"
        title={importing ? "Import a key" : "Create this phone's key"}
        onBack={() => undefined}
        centered
      >
        <Result state="working" title="Creating your key" />
      </SetupFrame>
    );
  }

  if (view === "created" && created) {
    return (
      <SetupFrame
        key="created"
        title={importing ? "Import a key" : "Create this phone's key"}
        onBack={leave}
        centered
        actions={
          <>
            {importing ? null : (
              <Button
                variant="tonal"
                icon="download"
                label="Save a backup"
                large
                full
                disabled={busy}
                onPress={() => router.push("/settings/export-key")}
              />
            )}
            <Button
              variant="filled"
              label="Continue"
              large
              full
              disabled={busy}
              onPress={() => void proceed(created)}
            />
          </>
        }
        overlay={dialog}
      >
        <Result state="ok" title={importing ? "Key imported" : "Key created"} />
        <CodeBlock
          label="Fingerprint"
          text={groupFingerprint(created.fingerprint)}
          fingerprint
        />
      </SetupFrame>
    );
  }

  if (view === "existing" && existing) {
    return (
      <SetupFrame
        key="existing"
        title="This phone's key"
        onBack={leave}
        centered
        actions={
          <>
            <Button
              variant="filled"
              label="Continue"
              large
              full
              disabled={busy}
              onPress={() => void proceed(existing)}
            />
            <Button
              variant="text"
              label="Import a key instead"
              large
              full
              disabled={busy}
              onPress={() => go("import")}
            />
          </>
        }
        overlay={dialog}
      >
        <CodeBlock
          label="Fingerprint"
          text={groupFingerprint(existing.fingerprint)}
          fingerprint
        />
      </SetupFrame>
    );
  }

  if (view === "import") {
    return (
      <SetupFrame
        key="import"
        step={{ icon: "key", title: "Import a key" }}
        onBack={leave}
        actions={
          <>
            <Button
              variant="filled"
              label="Next"
              large
              full
              disabled={!hasKey || checking}
              onPress={() => void nextFromSource()}
            />
            {otherMode ? null : (
              <Button
                variant="text"
                label={
                  existing ? "Use this phone's key" : "Create a new key instead"
                }
                large
                full
                onPress={() => {
                  clearSecrets();
                  setViewState(existing ? "existing" : "create");
                }}
              />
            )}
          </>
        }
        overlay={dialog}
      >
        <FormStack flush>
          <Segmented
            options={["File", "Paste"]}
            selected={source}
            onSelect={(index) => {
              setSource(index);
              setSourceError(undefined);
            }}
          />
          {source === 0 ? (
            <TextField
              label="Key file"
              value={fileName}
              editable={false}
              icon="note"
              mono
              error={sourceError}
              trailing={
                fileName
                  ? { icon: "close", label: "Clear file", onPress: clearFile }
                  : undefined
              }
            />
          ) : (
            <TextField
              label="Armored private key"
              value={pasted}
              onChangeText={(text) => {
                setPasted(text);
                setSourceError(undefined);
              }}
              multiline
              mono
              autoCapitalize="none"
              autoCorrect={false}
              error={sourceError}
            />
          )}
          {source === 0 && !fileName ? (
            <Button
              variant="tonal"
              icon="download"
              label="Choose key file"
              full
              onPress={() => void pickFile()}
            />
          ) : null}
        </FormStack>
      </SetupFrame>
    );
  }

  if (view === "backup") {
    return (
      <SetupFrame
        key="backup"
        step={{ icon: "lock", title: "Unlock the backup" }}
        onBack={() => void goBack()}
        actions={
          <Button
            variant="filled"
            label="Next"
            large
            full
            disabled={!backupCode || checking}
            onPress={() => void nextFromBackup()}
          />
        }
        overlay={dialog}
      >
        <FormStack flush>
          {source === 0 ? (
            <TextField
              label="Key file"
              value={fileName}
              editable={false}
              icon="note"
              mono
            />
          ) : null}
          <TextField
            label="Backup code"
            value={backupCode}
            onChangeText={(text) => {
              setBackupCode(text);
              setBackupError(undefined);
            }}
            secureTextEntry={!showPass}
            autoFocus
            autoCapitalize="none"
            autoCorrect={false}
            mono
            onSubmitEditing={() => {
              if (backupCode && !checking) void nextFromBackup();
            }}
            error={backupError}
            trailing={eye("backup code")}
          />
        </FormStack>
      </SetupFrame>
    );
  }

  if (view === "key-pass") {
    return (
      <SetupFrame
        key="key-pass"
        step={{ icon: "key", title: "Key passphrase" }}
        onBack={() => void goBack()}
        actions={
          <Button
            variant="filled"
            label="Next"
            large
            full
            disabled={!keyPass || checking}
            onPress={() => void nextFromKeyPass()}
          />
        }
        overlay={dialog}
      >
        <FormStack flush>
          <TextField
            label="Key passphrase"
            value={keyPass}
            onChangeText={(text) => {
              setKeyPass(text);
              setKeyPassError(undefined);
            }}
            secureTextEntry={!showPass}
            autoFocus
            autoCapitalize="none"
            autoCorrect={false}
            onSubmitEditing={() => {
              if (keyPass && !checking) void nextFromKeyPass();
            }}
            error={keyPassError}
            trailing={eye("passphrase")}
          />
        </FormStack>
      </SetupFrame>
    );
  }

  if (view === "set-pass") {
    return (
      <SetupFrame
        key="set-pass"
        step={{ icon: "shield", title: "Set a passphrase" }}
        onBack={() => void goBack()}
        actions={
          <>
            <Button
              variant="filled"
              label="Next"
              large
              full
              disabled={!canSetPass || checking}
              onPress={() => void nextFromSetPass(true)}
            />
            <Button
              variant="text"
              label="Continue without passphrase"
              large
              full
              disabled={checking}
              onPress={() => setNoPassOpen(true)}
            />
          </>
        }
        overlay={
          <>
            {dialog}
            <Dialog
              visible={noPassOpen}
              onClose={() => setNoPassOpen(false)}
              title="Import without a passphrase?"
              actions={
                <>
                  <Button
                    variant="text"
                    label="Cancel"
                    onPress={() => setNoPassOpen(false)}
                  />
                  <Button
                    variant="text"
                    label="Import"
                    onPress={() => {
                      setNoPassOpen(false);
                      void nextFromSetPass(false);
                    }}
                  />
                </>
              }
            />
          </>
        }
      >
        <FormStack flush>
          <TextField
            label="New passphrase"
            value={newPass}
            onChangeText={setNewPass}
            secureTextEntry={!showPass}
            autoFocus
            autoCapitalize="none"
            autoCorrect={false}
            error={shortPassphraseError(newPass)}
            trailing={eye("passphrase")}
          />
          <TextField
            label="Confirm passphrase"
            value={confirmPass}
            onChangeText={setConfirmPass}
            secureTextEntry={!showPass}
            autoCapitalize="none"
            autoCorrect={false}
            onSubmitEditing={() => {
              if (canSetPass && !checking) void nextFromSetPass(true);
            }}
            error={newMismatch ? "Passphrases do not match" : undefined}
            trailing={eye("passphrase")}
          />
        </FormStack>
      </SetupFrame>
    );
  }

  if (view === "fingerprint") {
    return (
      <SetupFrame
        key="fingerprint"
        step={{ icon: texts.icon, title: texts.unlock }}
        onBack={() => void goBack()}
        actions={
          <Button
            variant="filled"
            label="Import key"
            large
            full
            disabled={checking}
            onPress={() => void confirmImport()}
          />
        }
        overlay={dialog}
      >
        <FormStack flush>
          {/* "none" here only if the lock was removed while this step was open. */}
          {method !== "none" ? (
            <Group>
              <SwitchRow
                icon={texts.icon}
                title={texts.unlock}
                value={remember}
                onValueChange={setRemember}
              />
            </Group>
          ) : null}
        </FormStack>
      </SetupFrame>
    );
  }

  return (
    <SetupFrame
      key="create"
      title="Create this phone's key"
      onBack={leave}
      actions={
        <>
          <Button
            variant="filled"
            label="Create key"
            large
            full
            disabled={!canCreate}
            onPress={confirmCreate}
          />
          <Button
            variant="text"
            label="Import a key instead"
            large
            full
            onPress={() => setViewState("import")}
          />
        </>
      }
      overlay={dialog}
    >
      <FormStack>
        <TextField label="Name" value={name} onChangeText={setName} />
        <TextField
          label="Email"
          value={email}
          onChangeText={setEmail}
          keyboardType="email-address"
          autoCapitalize="none"
          autoCorrect={false}
        />
        <TextField
          label="Passphrase"
          value={pass}
          onChangeText={setPass}
          secureTextEntry={!showPass}
          autoCapitalize="none"
          autoCorrect={false}
          error={shortPassphraseError(pass)}
          trailing={{
            icon: showPass ? "eye-off" : "eye",
            label: showPass ? "Hide passphrase" : "Show passphrase",
            onPress: () => setShowPass((shown) => !shown),
          }}
        />
        <TextField
          label="Repeat passphrase"
          value={repeat}
          onChangeText={setRepeat}
          secureTextEntry={!showPass}
          autoCapitalize="none"
          autoCorrect={false}
          onSubmitEditing={confirmCreate}
          error={mismatch ? "Passphrases do not match" : undefined}
        />
        {method !== "none" ? (
          <Group>
            <SwitchRow
              icon={texts.icon}
              title={texts.unlock}
              value={remember}
              onValueChange={setRemember}
            />
          </Group>
        ) : null}
      </FormStack>
    </SetupFrame>
  );
}
