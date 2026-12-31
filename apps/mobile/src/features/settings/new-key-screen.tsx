import {
  entriesMissingKey,
  FfiError,
  type ProgressListener,
  reencryptEntries,
} from "@zarkey/native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { Button } from "../../components/button";
import { CodeBlock } from "../../components/code-block";
import { Dialog } from "../../components/dialog";
import { Group } from "../../components/group";
import { ProgressPanel } from "../../components/progress-panel";
import { Result } from "../../components/result";
import { SettingRow } from "../../components/setting-row";
import { SiteTile } from "../../components/site-tile";
import { TextField } from "../../components/text-field";
import { isUnusableKey } from "../../lib/error-text";
import { describeError, loadRemote, pushRemote } from "../../lib/git-sync";
import { appPaths } from "../../lib/paths";
import { useSession } from "../../lib/session";
import { useSettings } from "../../lib/settings";
import {
  addTrusted,
  firstSeenOf,
  removeTrusted,
  trustedFingerprints,
} from "../../lib/trusted-keys";
import {
  keyDisplayName,
  normalizeFingerprint,
} from "../../lib/trusted-keys-logic";
import { useVault } from "../../lib/vault";
import { sans, type Theme, useStyles } from "../../theme";
import { setMoveNotice } from "../vault/move-notice";
import { dayAndTime, groupFingerprint, plural } from "./format";
import { readPhoneKey, readRecipients } from "./keys-data";
import { Body, PageFrame } from "./page-frame";
import { readRemote, readSecretKey } from "./store-data";

type Phase =
  | { name: "review" }
  | { name: "starting" }
  | { name: "passphrase"; error?: string }
  | { name: "working"; done: number; total: number }
  | { name: "done"; count: number; failed: number; pushed: boolean | null }
  | { name: "failed"; kind: string; message?: string };

function errorKind(error: unknown): string {
  if (FfiError.instanceOf(error)) return error.inner.kind;
  return "unknown";
}

/** A key that arrived in the store through a sync: look at it, then trust it or remove it. */
export function NewKeyScreen() {
  const router = useRouter();
  const styles = useStyles(makeStyles);
  const { hasRemote } = useSettings();
  const session = useSession();
  const vault = useVault();
  const { fingerprint: param } = useLocalSearchParams<{
    fingerprint: string;
  }>();
  // The key comes from the store, never from the link.
  const recipient = useMemo(() => {
    const wanted = normalizeFingerprint(param ?? "");
    return (
      readRecipients(readPhoneKey()).find(
        (r) =>
          !r.isMe &&
          !!r.fingerprint &&
          normalizeFingerprint(r.fingerprint) === wanted,
      ) ?? null
    );
  }, [param]);
  const keyName =
    keyDisplayName(recipient?.userId, recipient?.shortId) ?? "key";
  const keyId = recipient?.userId ?? recipient?.shortId ?? "key";
  const fingerprint = recipient?.fingerprint
    ? normalizeFingerprint(recipient.fingerprint)
    : "";
  const found = fingerprint ? firstSeenOf(fingerprint) : null;
  const remote = readRemote();

  const [phase, setPhase] = useState<Phase>({ name: "review" });
  const [confirming, setConfirming] = useState(false);
  const [passphrase, setPassphrase] = useState("");
  const [shown, setShown] = useState(false);
  const [path, setPath] = useState<string | undefined>();
  const abort = useRef<AbortController | null>(null);
  const started = useRef(false);
  // Trust added by this screen, remembered across a passphrase retry.
  const addedTrust = useRef(false);

  useEffect(() => {
    if (!recipient) router.back();
  }, [recipient, router]);

  // Back to the vault, wherever this screen was opened from.
  const toVault = useCallback(() => {
    vault.reload();
    if (router.canDismiss()) router.dismissAll();
    else router.replace("/");
  }, [router, vault]);

  const pushChanges = useCallback(async (): Promise<boolean | null> => {
    if (!hasRemote) return null;
    try {
      const saved = await loadRemote();
      if (!saved) return null;
      await pushRemote(saved, `Trust key ${keyId}`);
      return true;
    } catch {
      return false;
    }
  }, [hasRemote, keyId]);

  const run = useCallback(
    async (secret: string) => {
      const key = readSecretKey();
      if (!key || !fingerprint) {
        setPhase({ name: "failed", kind: key ? "not-found" : "no-key" });
        return;
      }
      if (!trustedFingerprints().includes(fingerprint)) {
        addedTrust.current = true;
      }
      addTrusted(fingerprint);
      let missing: string[];
      try {
        missing = entriesMissingKey(
          appPaths.store,
          fingerprint,
          undefined,
        ).missing;
      } catch (error) {
        setPhase({ name: "failed", kind: errorKind(error) });
        return;
      }
      if (missing.length === 0) {
        setMoveNotice({ text: `${keyName} trusted.`, alert: false });
        toVault();
        return;
      }
      const controller = new AbortController();
      abort.current = controller;
      setPath(`${missing[0]}.gpg`);
      setPhase({ name: "working", done: 0, total: missing.length });
      const listener: ProgressListener = {
        onProgress: (done, total) => {
          setPath(`${missing[Math.min(done, missing.length - 1)]}.gpg`);
          setPhase({ name: "working", done, total });
        },
      };
      try {
        const report = await reencryptEntries(
          appPaths.store,
          key,
          secret,
          trustedFingerprints(),
          missing,
          listener,
          { signal: controller.signal },
        );
        const pushed = await pushChanges();
        setPhase({
          name: "done",
          count: report.succeeded,
          failed: report.failed.length,
          pushed,
        });
      } catch (error) {
        if (controller.signal.aborted) {
          // The key stays trusted; the rest is picked up on a later sync.
          toVault();
        } else if (errorKind(error) === "wrong-passphrase") {
          setPhase({ name: "passphrase", error: "Wrong passphrase" });
        } else {
          const kind = errorKind(error);
          let message: string | undefined;
          if (isUnusableKey(kind)) {
            message = describeError(error);
            // Ask about this key again later, and keep it from blocking other saves.
            if (addedTrust.current) {
              try {
                removeTrusted(fingerprint);
              } catch {
                // The key stays trusted; the failure screen still shows.
              }
            }
          }
          setPhase({ name: "failed", kind, message });
        }
      } finally {
        abort.current = null;
      }
    },
    [fingerprint, keyName, pushChanges, toVault],
  );

  // Runs only from the Trust button in the dialog, never on mount.
  const start = async () => {
    if (started.current || !recipient) return;
    started.current = true;
    setConfirming(false);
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

  const retryPush = async () => {
    if (phase.name !== "done") return;
    const pushed = await pushChanges();
    setPhase({ ...phase, pushed });
  };

  if (!recipient) {
    return (
      <PageFrame title="New key" onBack={() => router.back()}>
        <Body>{null}</Body>
      </PageFrame>
    );
  }

  if (phase.name === "done") {
    const pushFailed = phase.pushed === false;
    return (
      <PageFrame
        title={keyName}
        onBack={toVault}
        centered
        actions={
          <>
            {pushFailed ? (
              <Button
                variant="filled"
                label="Try again"
                large
                full
                onPress={() => void retryPush()}
              />
            ) : null}
            <Button
              variant={pushFailed ? "text" : "filled"}
              label="Done"
              large
              full
              onPress={toVault}
            />
          </>
        }
      >
        <Body>
          <Result
            state={phase.failed > 0 || pushFailed ? "failed" : "ok"}
            title={
              pushFailed
                ? "Could not push"
                : phase.failed > 0
                  ? `${phase.failed} of ${phase.count + phase.failed} not updated`
                  : `${keyName} added`
            }
            text={
              pushFailed
                ? "Saved on this phone, not pushed"
                : `${plural(phase.count, "entry", "entries")} re-encrypted${
                    phase.pushed === true ? " and pushed" : ""
                  }`
            }
          />
        </Body>
      </PageFrame>
    );
  }

  if (phase.name === "failed") {
    return (
      <PageFrame
        title={keyName}
        centered
        actions={
          <Button variant="filled" label="Done" large full onPress={toVault} />
        }
      >
        <Body>
          <Result
            state="failed"
            title="Could not add the key"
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
        title={`Adding ${keyName}`}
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

  if (phase.name === "working" || phase.name === "starting") {
    const working = phase.name === "working" ? phase : null;
    return (
      <PageFrame
        title={`Adding ${keyName}`}
        onBack={cancel}
        centered
        actions={
          <Button
            variant="outlined"
            label="Cancel"
            large
            full
            onPress={cancel}
          />
        }
      >
        <Body>
          <ProgressPanel
            chip="Using this phone's key"
            chipIcon="key"
            count={working?.done ?? 0}
            total={working?.total ?? 0}
            path={path}
          />
        </Body>
      </PageFrame>
    );
  }

  return (
    <PageFrame
      title="New key"
      actions={
        <>
          <Button
            variant="filled"
            icon="check"
            label="Trust"
            large
            full
            onPress={() => setConfirming(true)}
          />
          <Button
            variant="danger-outlined"
            icon="trash"
            label="Remove from store"
            large
            full
            onPress={() =>
              router.push({
                pathname: "/settings/remove-device",
                params: { id: recipient.id },
              })
            }
          />
        </>
      }
      overlay={
        <Dialog
          visible={confirming}
          onClose={() => setConfirming(false)}
          title={`Trust ${keyId}?`}
          text="New entries saved on this phone will open on that key too."
          actions={
            <>
              <Button
                variant="text"
                label="Cancel"
                onPress={() => setConfirming(false)}
              />
              <Button
                variant="filled"
                label="Trust"
                onPress={() => void start()}
              />
            </>
          }
        />
      }
    >
      <Body>
        <View style={styles.head}>
          <SiteTile size="lg" kind="key" />
          <Text style={styles.headTitle} numberOfLines={2}>
            {keyId}
          </Text>
        </View>
        <CodeBlock
          label="Fingerprint"
          text={groupFingerprint(fingerprint)}
          fingerprint
        />
        <Group>
          {found !== null ? (
            <SettingRow
              icon="clock"
              title="Found"
              value={dayAndTime(found)}
              noChevron
            />
          ) : null}
          {remote ? (
            <SettingRow
              icon="sync"
              title="Came with sync from"
              value={remote.url.replace(/^https?:\/\//, "")}
              noChevron
            />
          ) : null}
        </Group>
      </Body>
    </PageFrame>
  );
}

const makeStyles = ({ colors }: Theme) =>
  StyleSheet.create({
    head: {
      alignItems: "center",
      gap: 12,
      paddingHorizontal: 8,
      paddingVertical: 8,
    },
    headTitle: {
      ...sans(26, { weight: 600, axis: "headline", tracking: -0.01 }),
      color: colors.onSurface,
      textAlign: "center",
    },
  });
