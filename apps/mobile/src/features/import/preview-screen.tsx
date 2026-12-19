import { Redirect, useRouter } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { Button } from "../../components/button";
import { Group } from "../../components/group";
import { SettingRow } from "../../components/setting-row";
import { Sheet } from "../../components/sheet";
import { SiteTile } from "../../components/site-tile";
import { Snackbar } from "../../components/snackbar";
import { TextField } from "../../components/text-field";
import type { UnlockResult } from "../../lib/session";
import { sans, type Theme, useStyles } from "../../theme";
import { Body, PageFrame } from "../settings/page-frame";
import { UnlockGate } from "../vault/unlock-gate";
import { useImport } from "./import-flow";
import { countText } from "./labels";

/** Preview of a password file, and the one unlock that compares duplicates. */
export function PreviewScreen() {
  const flow = useImport();
  if (!flow.preview) return <Redirect href="/import" />;
  const needsUnlock =
    flow.preview.duplicates > 0 && !flow.report && !flow.unlockDismissed;
  if (!needsUnlock) return <PreviewBody />;
  return (
    <UnlockGate
      onBack={flow.dismissUnlock}
      waiting={<PreviewBody busy />}
      renderPrompt={({ onSubmit }) => (
        <>
          <PreviewBody busy />
          <UnlockSheet onSubmit={onSubmit} onClose={flow.dismissUnlock} />
        </>
      )}
    >
      <Comparing />
    </UnlockGate>
  );
}

/** Rendered once unlocked: reads the duplicates, then the preview shows the result. */
function Comparing() {
  const flow = useImport();
  const { resolve, dismissUnlock } = flow;
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void resolve().then((ok) => {
      if (!ok) dismissUnlock();
    });
  }, [resolve, dismissUnlock]);
  return <PreviewBody busy />;
}

type UnlockSheetProps = {
  onSubmit: (passphrase: string) => Promise<UnlockResult>;
  onClose: () => void;
};

/** Passphrase step over the preview, when the fingerprint is not set up or was declined. */
function UnlockSheet({ onSubmit, onClose }: UnlockSheetProps) {
  const [value, setValue] = useState("");
  const [shown, setShown] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    if (!value || busy) return;
    setBusy(true);
    setError(undefined);
    const result = await onSubmit(value);
    setBusy(false);
    if (result === "wrong") setError("Wrong passphrase");
    else if (result === "error") setError("The key could not be read");
  };

  return (
    <Sheet
      visible
      onClose={onClose}
      title="Unlock to compare"
      actions={
        <>
          <Button variant="text" label="Not now" onPress={onClose} />
          <Button
            variant="filled"
            label="Unlock"
            disabled={!value || busy}
            onPress={() => void submit()}
          />
        </>
      }
    >
      <TextField
        label="Passphrase"
        value={value}
        onChangeText={(text) => {
          setValue(text);
          if (error) setError(undefined);
        }}
        error={error}
        secureTextEntry={!shown}
        autoFocus
        autoCapitalize="none"
        autoCorrect={false}
        onSubmitEditing={() => void submit()}
        trailing={{
          icon: shown ? "eye-off" : "eye",
          label: shown ? "Hide passphrase" : "Show passphrase",
          onPress: () => setShown((current) => !current),
        }}
      />
    </Sheet>
  );
}

function PreviewBody({ busy }: { busy?: boolean }) {
  const router = useRouter();
  const flow = useImport();
  const styles = useStyles(makeStyles);
  const [hidden, setHidden] = useState(false);
  const { preview, report } = flow;
  if (!preview) return null;

  const merged = report?.merged.length ?? 0;
  const conflicts = report?.conflicts.length ?? 0;
  const identical = report?.identical.length ?? 0;
  const logins =
    flow.kind === "codes"
      ? countText(preview.total, "code", "codes")
      : countText(preview.total, "login", "logins");

  return (
    <PageFrame
      title="Import"
      onBack={() => router.back()}
      actions={
        <>
          {conflicts > 0 ? (
            <Button
              variant="tonal"
              label="Review conflicts"
              large
              full
              disabled={busy}
              onPress={() => router.push("/import/conflicts")}
            />
          ) : null}
          <Button
            variant="filled"
            label="Import"
            large
            full
            disabled={busy || preview.total === 0}
            onPress={() => router.push("/import/progress")}
          />
        </>
      }
      overlay={
        <Snackbar
          visible={flow.compareFailed && !hidden}
          text="Could not compare entries"
          icon="alert"
          onDismiss={() => setHidden(true)}
        />
      }
    >
      <View style={styles.head}>
        <SiteTile kind="note" size="lg" />
        <View style={styles.headText}>
          <Text style={styles.source}>{preview.source}</Text>
          <Text style={styles.total}>{logins}</Text>
        </View>
      </View>
      <Body>
        <Group>
          <SettingRow
            icon="plus"
            title="New"
            trail={String(preview.newEntries)}
            noChevron
          />
          {!report && preview.duplicates > 0 ? (
            <SettingRow
              icon="check"
              title="Already in store"
              trail={String(preview.duplicates)}
              noChevron
            />
          ) : null}
          {identical > 0 ? (
            <SettingRow
              icon="check"
              title="Already in store"
              value="Same, skipped"
              trail={String(identical)}
              noChevron
            />
          ) : null}
          {merged > 0 ? (
            <SettingRow
              icon="plus"
              title="Merged"
              trail={String(merged)}
              noChevron
            />
          ) : null}
          {conflicts > 0 ? (
            <SettingRow
              icon="alert"
              title="Conflicts"
              trail={String(conflicts)}
              noChevron
            />
          ) : null}
          {flow.kind !== "codes" && preview.withOneTimeCode > 0 ? (
            <SettingRow
              icon="clock"
              title="With one-time codes"
              trail={String(preview.withOneTimeCode)}
              noChevron
            />
          ) : null}
          {preview.withExtraFields > 0 ? (
            <SettingRow
              icon="note"
              title="Extra fields"
              trail={String(preview.withExtraFields)}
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
      flexDirection: "row",
      alignItems: "center",
      gap: 16,
      paddingHorizontal: 24,
      paddingTop: 6,
      paddingBottom: 16,
    },
    headText: { flex: 1, minWidth: 0 },
    source: {
      ...sans(32, {
        weight: 600,
        axis: "headline",
        tracking: -0.015,
        leading: 1.05,
      }),
      color: colors.onSurface,
    },
    total: {
      ...sans(18),
      marginTop: 2,
      color: colors.onSurfaceVariant,
    },
  });
