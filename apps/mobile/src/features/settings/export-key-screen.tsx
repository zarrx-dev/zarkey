import { generateBackupCode } from "@zarkey/native";
import { useRouter } from "expo-router";
import { useEffect, useState } from "react";
import { Linking, StyleSheet, View } from "react-native";
import { BackupCode } from "../../components/backup-code";
import { Button } from "../../components/button";
import { CheckRow } from "../../components/check-row";
import { CodeBlock } from "../../components/code-block";
import { Result } from "../../components/result";
import { Snackbar } from "../../components/snackbar";
import { StepHead } from "../../components/step-head";
import {
  buildKeyFile,
  exportFileName,
  KEY_IMPORT_HELP_URL,
  removeSharedKeyFiles,
  saveKeyFile,
  shareKeyFile,
} from "../../lib/key-export";
import { useSession } from "../../lib/session";
import { gap } from "../../theme";
import { UnlockGate } from "../vault/unlock-gate";
import { readPhoneKey } from "./keys-data";
import { PageFrame } from "./page-frame";

const CONFIRM_TEXT =
  "I have written down the backup code. Without it, this key file cannot be opened and the key cannot be restored.";

type Done = "saved" | "shared";

/** Export key (design 2026-12-06-13): the backup code, then the key file saved or shared. */
export function ExportKeyScreen() {
  const router = useRouter();
  return (
    <UnlockGate onBack={() => router.back()}>
      <ExportKeyFlow />
    </UnlockGate>
  );
}

function ExportKeyFlow() {
  const router = useRouter();
  const session = useSession();
  const { holdScreenSecure } = session;
  // A new code every time the screen opens; it lives only in this component.
  const [code, setCode] = useState(() => generateBackupCode());
  const [fileName] = useState(() => {
    const phone = readPhoneKey();
    return phone ? exportFileName(phone.fingerprint) : "";
  });
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<Done | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  // Screenshots stay blocked here whatever the setting says; shared files are removed on leaving.
  useEffect(() => {
    removeSharedKeyFiles();
    const release = holdScreenSecure();
    return () => {
      release();
      removeSharedKeyFiles();
    };
  }, [holdScreenSecure]);

  const finish = (kind: Done) => {
    setCode("");
    setConfirmed(false);
    setDone(kind);
  };

  const run = async (kind: Done) => {
    if (!confirmed || busy || !fileName) return;
    setBusy(true);
    try {
      const secretKey = await session.readSecretKey();
      const content = await buildKeyFile(secretKey, code);
      if (kind === "saved") {
        if (await saveKeyFile(fileName, content)) finish("saved");
      } else {
        await shareKeyFile(fileName, content);
        finish("shared");
      }
    } catch {
      setMessage(
        kind === "saved"
          ? "Could not save the key file"
          : "Could not share the key file",
      );
    } finally {
      setBusy(false);
    }
  };

  if (done) {
    return (
      <PageFrame
        title="Export key"
        centered
        actions={
          <>
            {KEY_IMPORT_HELP_URL ? (
              <Button
                variant="tonal"
                icon="link"
                label="How to import"
                large
                full
                onPress={() => void Linking.openURL(KEY_IMPORT_HELP_URL)}
              />
            ) : null}
            <Button
              variant="filled"
              label="Done"
              large
              full
              onPress={() => router.back()}
            />
          </>
        }
      >
        <View style={styles.stack}>
          <Result
            state="ok"
            title={done === "saved" ? "Key file saved" : "Key file shared"}
          />
          <CodeBlock label="File" text={fileName} />
        </View>
      </PageFrame>
    );
  }

  return (
    <PageFrame
      title="Export key"
      actions={
        <>
          <Button
            variant="tonal"
            icon="share"
            label="Share backup"
            large
            full
            disabled={!confirmed || busy}
            onPress={() => void run("shared")}
          />
          <Button
            variant="filled"
            icon="download"
            label="Save backup"
            large
            full
            disabled={!confirmed || busy}
            onPress={() => void run("saved")}
          />
        </>
      }
      overlay={
        <Snackbar
          visible={message !== null}
          text={message ?? ""}
          onDismiss={() => setMessage(null)}
        />
      }
    >
      <View style={styles.stack}>
        <StepHead icon="download" title="Write down the backup code" />
        <BackupCode code={code} />
        <CodeBlock label="File" text={fileName} />
        <CheckRow
          label={CONFIRM_TEXT}
          checked={confirmed}
          onChange={setConfirmed}
        />
      </View>
    </PageFrame>
  );
}

const styles = StyleSheet.create({
  stack: { gap: gap.g3, paddingHorizontal: gap.g4 },
});
