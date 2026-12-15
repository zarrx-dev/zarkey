import {
  createStore,
  generateKey,
  type ImportedKey,
  importSecretKeyBytes,
  importUnprotectedKey,
  inspectKeyFile,
  KeyFileKind_Tags,
  type RecipientInput,
  reprotectKey,
  unwrapKeyFile,
} from "@zarkey/native";
import * as Device from "expo-device";
import * as DocumentPicker from "expo-document-picker";
import { useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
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
import { directoryExists, textToBytes } from "../../lib/files";
import { describeError } from "../../lib/git-sync";
import { listOtherKeys, saveOtherKey } from "../../lib/other-keys";
import { appPaths } from "../../lib/paths";
import { useSession } from "../../lib/session";
import { ensureTrustedSeeded } from "../../lib/trusted-keys";
import { groupFingerprint } from "../settings/format";
import { readPhoneKey } from "../settings/keys-data";
import { UnlockGate } from "../vault/unlock-gate";
import { readUriBytes, removeIfPresent } from "./setup-files";
import { FormStack, SetupFrame } from "./setup-frame";
import {
  isUnsupportedKeyProtection,
  isWrongPassphrase,
  MIN_PASSPHRASE,
  parseMode,
  savePhoneKeys,
  shortPassphraseError,
  storeIncludes,
} from "./setup-logic";

type View =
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
 * Create or import this phone's key (design 05), or with `other=1` import another key besides
 * it (design 2026-12-05-14), which needs the phone passphrase first.
 */
export function PhoneKeyScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ other?: string }>();
  if (params.other === "1") {
    return (
      <UnlockGate onBack={() => router.back()}>
        <PhoneKeyFlow />
      </UnlockGate>
    );
  }
  return <PhoneKeyFlow />;
}

function PhoneKeyFlow() {
  const router = useRouter();
  const session = useSession();
  const params = useLocalSearchParams<{
    mode?: string;
    start?: string;
    other?: string;
  }>();
  const otherMode = params.other === "1";
  const mode = parseMode(params.mode);

  const [view, setViewState] = useState<View>(
    params.start === "import" ? "import" : "create",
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

  /** Saves the key, unlocks the session with its passphrase and offers the fingerprint. */
  const finishKey = async (
    secretKey: string,
    publicKey: string,
    fingerprint: string,
    passphrase: string,
  ) => {
    savePhoneKeys(secretKey, publicKey);
    const result = await session.unlockWithPassphrase(passphrase);
    if (result !== "ok") {
      removeIfPresent(appPaths.phoneSecretKey);
      removeIfPresent(appPaths.phonePublicKey);
      throw new Error("The key could not be unlocked");
    }
    if (remember) {
      try {
        await session.rememberPassphrase();
      } catch {
        // The passphrase still works; fingerprint unlock can be turned on later.
      }
    }
    setCreated({ fingerprint, publicKey });
    setViewState("created");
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
      setChecked({ key, passphrase: keyPass });
      go("fingerprint");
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
      setChecked({ key, passphrase: withPassphrase ? newPass : "" });
      go("fingerprint");
    } catch (error) {
      setFailure(describeError(error));
    } finally {
      setChecking(false);
    }
  };

  const importKey = async () => {
    if (!checked) return;
    setImporting(true);
    setViewState("working");
    try {
      const { key, passphrase } = checked;
      await finishKey(
        key.secretKey,
        key.publicKey,
        key.fingerprint,
        passphrase,
      );
      clearSecrets();
    } catch (error) {
      setFailure(describeError(error));
      setViewState("fingerprint");
    }
  };

  /** One step back, clearing what the left step held; false when the screen should just go back. */
  const goBack = (): boolean => {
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
        go(wrappedBytes ? "backup" : "import");
        return true;
      case "fingerprint":
        setChecked(null);
        go(keyIsProtected ? "key-pass" : "set-pass");
        return true;
      case "working":
        return true;
      default:
        return false;
    }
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

  const proceed = async () => {
    if (!created || busy) return;
    if (otherMode) {
      router.back();
      return;
    }
    if (mode === "clone") {
      router.replace(
        storeIncludes(created.publicKey)
          ? "/setup/done?kind=added"
          : "/setup/add-phone",
      );
      return;
    }
    setBusy(true);
    try {
      const alreadyThere =
        directoryExists(appPaths.store) && storeIncludes(created.publicKey);
      if (!alreadyThere) {
        const recipient: RecipientInput = {
          fingerprint: created.fingerprint,
          publicKey: created.publicKey,
        };
        await createStore(appPaths.store, [recipient], mode === "new");
      }
      ensureTrustedSeeded();
      router.replace(
        mode === "new" ? "/setup/remote?mode=new" : "/setup/done?kind=created",
      );
    } catch (error) {
      setFailure(describeError(error));
      setBusy(false);
    }
  };

  const dialog = (
    <Dialog
      visible={failure !== null}
      onClose={() => setFailure(null)}
      icon="alert"
      title={failure ?? ""}
      actions={
        <Button variant="text" label="Close" onPress={() => setFailure(null)} />
      }
    />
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
              onPress={() => void proceed()}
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

  if (view === "import") {
    return (
      <SetupFrame
        key="import"
        step={{ icon: "key", title: "Import a key" }}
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
                label="Create a new key instead"
                large
                full
                onPress={() => {
                  clearSecrets();
                  setViewState("create");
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
        step={{ icon: "finger", title: "Unlock with fingerprint" }}
        onBack={() => void goBack()}
        actions={
          <Button
            variant="filled"
            label="Import key"
            large
            full
            onPress={() => void importKey()}
          />
        }
        overlay={dialog}
      >
        <FormStack flush>
          <Group>
            <SwitchRow
              icon="finger"
              title="Unlock with fingerprint"
              value={remember}
              onValueChange={setRemember}
            />
          </Group>
        </FormStack>
      </SetupFrame>
    );
  }

  return (
    <SetupFrame
      key="create"
      title="Create this phone's key"
      actions={
        <>
          <Button
            variant="filled"
            label="Create key"
            large
            full
            disabled={!canCreate}
            onPress={() => void create()}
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
          onSubmitEditing={() => {
            if (canCreate) void create();
          }}
          error={mismatch ? "Passphrases do not match" : undefined}
        />
        <Group>
          <SwitchRow
            icon="finger"
            title="Unlock with fingerprint"
            value={remember}
            onValueChange={setRemember}
          />
        </Group>
      </FormStack>
    </SetupFrame>
  );
}
