import {
  FfiError,
  type ProgressListener,
  readGpgId,
  reencryptAll,
  writeGpgId,
} from "@zarkey/native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useCallback, useMemo, useRef, useState } from "react";
import { Linking, StyleSheet, View } from "react-native";
import { Button } from "../../components/button";
import { Dialog } from "../../components/dialog";
import { Group } from "../../components/group";
import { ProgressPanel } from "../../components/progress-panel";
import { Result } from "../../components/result";
import { SettingRow } from "../../components/setting-row";
import { TextField } from "../../components/text-field";
import { isUnusableKey } from "../../lib/error-text";
import { describeError, loadRemote, pushRemote } from "../../lib/git-sync";
import { appPaths } from "../../lib/paths";
import { useSession } from "../../lib/session";
import { removePath, useSettings } from "../../lib/settings";
import { removeTrusted, trustedFingerprints } from "../../lib/trusted-keys";
import {
  keyDisplayName,
  normalizeFingerprint,
} from "../../lib/trusted-keys-logic";
import { useVault } from "../../lib/vault";
import { readPhoneKey, readRecipients } from "./keys-data";
import { Body, PageFrame } from "./page-frame";
import { deployKeysUrl, readRemote, readSecretKey } from "./store-data";

type Phase =
  | { name: "confirm" }
  | { name: "starting" }
  | { name: "passphrase"; error?: string }
  | { name: "working"; done: number; total: number }
  | { name: "done"; failed: number; total: number; pushed: boolean | null }
  | { name: "failed"; kind: string; message?: string };

function errorKind(error: unknown): string {
  if (FfiError.instanceOf(error)) return error.inner.kind;
  return "unknown";
}

export function RemoveDeviceScreen() {
  const router = useRouter();
  const { hasRemote } = useSettings();
  const session = useSession();
  const vault = useVault();
  const { id } = useLocalSearchParams<{ id: string }>();
  // Only a current recipient other than this phone can be removed; the name
  // comes from the store, never from the link.
  const recipient = useMemo(() => {
    const found = readRecipients(readPhoneKey()).find((r) => r.id === id);
    return found && !found.isMe ? found : null;
  }, [id]);
  const deviceName =
    keyDisplayName(recipient?.userId, recipient?.shortId) ?? "device";
  const deviceId = recipient?.userId ?? recipient?.shortId ?? "device";
  const [phase, setPhase] = useState<Phase>(
    recipient ? { name: "confirm" } : { name: "failed", kind: "not-found" },
  );
  const [passphrase, setPassphrase] = useState("");
  const [shown, setShown] = useState(false);
  const abort = useRef<AbortController | null>(null);
  const started = useRef(false);

  const run = useCallback(
    async (secret: string) => {
      const key = readSecretKey();
      if (!key) {
        setPhase({ name: "failed", kind: "no-key" });
        return;
      }
      let previous: string[];
      try {
        previous = readGpgId(appPaths.store, "");
      } catch (error) {
        setPhase({ name: "failed", kind: errorKind(error) });
        return;
      }
      const remaining = previous.filter((line) => line !== id);
      if (remaining.length === 0 || remaining.length === previous.length) {
        setPhase({ name: "failed", kind: "invalid-input" });
        return;
      }
      const stored = readRecipients(null).find((r) => r.id === id)?.fingerprint;
      const removed = stored ? normalizeFingerprint(stored) : "";
      const controller = new AbortController();
      abort.current = controller;
      setPhase({ name: "working", done: 0, total: 0 });
      const listener: ProgressListener = {
        onProgress: (done, total) => setPhase({ name: "working", done, total }),
      };
      try {
        writeGpgId(appPaths.store, "", remaining);
        const report = await reencryptAll(
          appPaths.store,
          key,
          secret,
          trustedFingerprints().filter((value) => value !== removed),
          listener,
          { signal: controller.signal },
        );
        if (stored) {
          removePath(`${appPaths.store}/.public-keys/${stored}.asc`);
          removeTrusted(stored);
        }
        vault.reload();
        let pushed: boolean | null = null;
        if (hasRemote) {
          try {
            const saved = await loadRemote();
            if (saved) {
              await pushRemote(saved, `Remove ${deviceId}`);
              pushed = true;
            }
          } catch {
            pushed = false;
          }
        }
        setPhase({
          name: "done",
          failed: report.failed.length,
          total: report.total,
          pushed,
        });
      } catch (error) {
        try {
          writeGpgId(appPaths.store, "", previous);
        } catch {
          // The recipient list stays as written; the failure screen still shows.
        }
        if (controller.signal.aborted) {
          router.back();
        } else if (errorKind(error) === "wrong-passphrase") {
          setPhase({ name: "passphrase", error: "Wrong passphrase" });
        } else {
          const kind = errorKind(error);
          setPhase({
            name: "failed",
            kind,
            message: isUnusableKey(kind) ? describeError(error) : undefined,
          });
        }
      } finally {
        abort.current = null;
      }
    },
    [id, deviceId, hasRemote, router, vault],
  );

  // Runs only from the Remove button, never on mount.
  const start = async () => {
    if (started.current || !recipient) return;
    started.current = true;
    setPhase({ name: "starting" });
    // Use the unlock session when there is one, else the fingerprint, else ask.
    let secret = session.unlocked ? session.getPassphrase() : null;
    if (secret === null && session.remembered) {
      if (await session.unlockWithFingerprint()) {
        secret = session.getPassphrase();
      }
    }
    // A key without a passphrase needs nothing typed.
    if (secret === null && session.keyProtected === false) secret = "";
    if (secret !== null) {
      await run(secret);
      return;
    }
    setPhase({ name: "passphrase" });
  };

  const cancel = () => {
    if (abort.current) abort.current.abort();
    else router.back();
  };

  const submit = () => {
    const secret = passphrase;
    setPassphrase("");
    void run(secret);
  };

  // This screen replaced the device page, so Cancel replaces it back.
  const backToDevice = () =>
    router.replace({ pathname: "/settings/device", params: { id } });

  const remote = readRemote();
  const keysPage = remote ? deployKeysUrl(remote.url) : null;

  if (phase.name === "confirm") {
    return (
      <PageFrame
        title={deviceName}
        onBack={backToDevice}
        overlay={
          <Dialog
            visible
            onClose={backToDevice}
            icon="trash"
            title={`Remove ${deviceId}?`}
            actions={
              <>
                <Button variant="text" label="Cancel" onPress={backToDevice} />
                <Button
                  variant="danger"
                  label="Remove"
                  onPress={() => void start()}
                />
              </>
            }
          />
        }
      >
        <Body>{null}</Body>
      </PageFrame>
    );
  }

  if (phase.name === "done") {
    return (
      <PageFrame
        title={`Removing ${deviceName}`}
        onBack={() => router.replace("/settings/keys")}
        centered
        actions={
          <Button
            variant="filled"
            label="Done"
            large
            full
            onPress={() => router.replace("/settings/keys")}
          />
        }
      >
        <Body>
          <View style={styles.result}>
            <Result
              state={phase.failed > 0 ? "failed" : "ok"}
              title={
                phase.failed > 0
                  ? `${phase.failed} of ${phase.total} not updated`
                  : `${deviceName} removed`
              }
              text={
                phase.pushed === true
                  ? "Pushed to origin"
                  : phase.pushed === false
                    ? "Saved on this phone, not pushed"
                    : "Saved on this phone"
              }
            />
          </View>
          <Group>
            {keysPage ? (
              <SettingRow
                icon="link"
                title="Remove its SSH key from GitHub"
                onPress={() => void Linking.openURL(keysPage)}
              />
            ) : null}
            <SettingRow
              icon="history"
              title="Review passwords it could read"
              onPress={() => router.push("/settings/review")}
            />
          </Group>
        </Body>
      </PageFrame>
    );
  }

  if (phase.name === "failed") {
    return (
      <PageFrame
        title={`Removing ${deviceName}`}
        centered
        actions={
          <Button
            variant="filled"
            label="Done"
            large
            full
            onPress={() => router.back()}
          />
        }
      >
        <Body>
          <Result
            state="failed"
            title="Could not remove the device"
            text={phase.message ?? phase.kind}
            monoText={!phase.message}
          />
        </Body>
      </PageFrame>
    );
  }

  if (phase.name === "passphrase") {
    return (
      <PageFrame
        title={`Removing ${deviceName}`}
        actions={
          <Button
            variant="filled"
            label="Continue"
            large
            full
            disabled={passphrase.length === 0}
            onPress={submit}
          />
        }
      >
        <Body>
          <TextField
            label="Passphrase"
            icon="lock"
            value={passphrase}
            onChangeText={setPassphrase}
            secureTextEntry={!shown}
            autoCapitalize="none"
            autoCorrect={false}
            autoFocus
            error={phase.error}
            onSubmitEditing={() => passphrase.length > 0 && submit()}
            trailing={{
              icon: shown ? "eye-off" : "eye",
              label: shown ? "Hide passphrase" : "Show passphrase",
              onPress: () => setShown(!shown),
            }}
          />
        </Body>
      </PageFrame>
    );
  }

  const working = phase.name === "working" ? phase : null;
  return (
    <PageFrame
      title={`Removing ${deviceName}`}
      onBack={cancel}
      centered
      actions={
        <Button variant="outlined" label="Cancel" large full onPress={cancel} />
      }
    >
      <Body>
        <ProgressPanel
          chip="Using this phone's key"
          chipIcon="key"
          count={working?.done ?? 0}
          total={working?.total ?? 0}
        />
      </Body>
    </PageFrame>
  );
}

const styles = StyleSheet.create({
  result: { paddingBottom: 28 },
});
