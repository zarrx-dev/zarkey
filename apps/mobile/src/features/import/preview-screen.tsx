import type { DuplicateReport } from "@zarkey/native";
import { Redirect, useRouter } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { Button } from "../../components/button";
import { CheckRow } from "../../components/check-row";
import { Group } from "../../components/group";
import { SettingRow } from "../../components/setting-row";
import { Sheet } from "../../components/sheet";
import { SiteTile } from "../../components/site-tile";
import { Snackbar } from "../../components/snackbar";
import { SwitchRow } from "../../components/switch-row";
import { TextField } from "../../components/text-field";
import type { UnlockResult } from "../../lib/session";
import { sans, type Theme, useStyles } from "../../theme";
import { Body, PageFrame } from "../settings/page-frame";
import { UnlockGate } from "../vault/unlock-gate";
import { useImport } from "./import-flow";
import { countText } from "./labels";

/** Preview of a password file, and the one unlock that compares duplicates. */
export function PreviewScreen() {
  const router = useRouter();
  const flow = useImport();
  // Encrypt usernames: Import was tapped and the entries are being read first.
  const [importing, setImporting] = useState(false);
  if (!flow.preview) return <Redirect href="/import" />;

  const start = () => {
    if (flow.needsCompare()) setImporting(true);
    else router.push("/import/progress");
  };
  // With encrypted usernames a password file is compared when Import is tapped, not before.
  const atImport = flow.kind === "passwords" && flow.encryptNames;
  const needsUnlock =
    !atImport &&
    flow.preview.duplicates > 0 &&
    !flow.report &&
    !flow.unlockDismissed;
  if (!importing && !needsUnlock) return <PreviewBody onImport={start} />;
  const cancel = importing ? () => setImporting(false) : flow.dismissUnlock;
  const waiting = <PreviewBody busy onImport={start} />;
  return (
    <UnlockGate
      onBack={cancel}
      waiting={waiting}
      renderPrompt={({ onSubmit, canRemember, rememberLabel }) => (
        <>
          {waiting}
          <UnlockSheet
            onSubmit={onSubmit}
            onClose={cancel}
            canRemember={canRemember}
            rememberLabel={rememberLabel}
          />
        </>
      )}
    >
      <Comparing
        onDone={(report) => {
          if (!importing) {
            if (!report) flow.dismissUnlock();
            return;
          }
          setImporting(false);
          if (!report) return;
          router.push(
            report.conflicts.length > 0
              ? "/import/conflicts"
              : "/import/progress",
          );
        }}
      />
    </UnlockGate>
  );
}

/** Rendered once unlocked: reads the duplicates, then the preview shows the result. */
function Comparing({
  onDone,
}: {
  onDone: (report: DuplicateReport | null) => void;
}) {
  const { resolve } = useImport();
  const started = useRef(false);
  const done = useRef(onDone);
  done.current = onDone;
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void resolve().then((report) => done.current(report));
  }, [resolve]);
  return <PreviewBody busy />;
}

type UnlockSheetProps = {
  onSubmit: (passphrase: string, remember: boolean) => Promise<UnlockResult>;
  onClose: () => void;
  canRemember: boolean;
  rememberLabel: string;
};

/** Passphrase step over the preview, when the fingerprint is not set up or was declined. */
function UnlockSheet({
  onSubmit,
  onClose,
  canRemember,
  rememberLabel,
}: UnlockSheetProps) {
  const [value, setValue] = useState("");
  const [remember, setRemember] = useState(false);
  const [shown, setShown] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    if (!value || busy) return;
    setBusy(true);
    setError(undefined);
    const result = await onSubmit(value, canRemember && remember);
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
      {canRemember ? (
        <CheckRow
          plain
          label={rememberLabel}
          checked={remember}
          onChange={setRemember}
        />
      ) : null}
    </Sheet>
  );
}

function PreviewBody({
  busy,
  onImport,
}: {
  busy?: boolean;
  onImport?: () => void;
}) {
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
            onPress={onImport}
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
        {flow.kind === "passwords" ? (
          <Group>
            <SwitchRow
              icon="lock"
              title="Encrypt usernames"
              value={flow.encryptNames}
              onValueChange={busy ? undefined : flow.changeEncryptNames}
            />
          </Group>
        ) : null}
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
