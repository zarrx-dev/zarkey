import { useRouter } from "expo-router";
import { useRef, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Button } from "../../components/button";
import { OptionCard } from "../../components/option-card";
import { Result } from "../../components/result";
import { sans, type Theme, useStyles } from "../../theme";
import { Body, PageFrame } from "../settings/page-frame";
import { QrScanner } from "../vault/qr-scanner";
import { useImport } from "./import-flow";
import { countText } from "./labels";

/** The same QR is read many times a second; look at it again only after this long. */
const SAME_CODE_MS = 2500;

/** Authenticator app: scan QR codes or choose an export file (design 2026-12-19-02). */
export function AuthenticatorScreen() {
  const router = useRouter();
  const flow = useImport();
  const styles = useStyles(makeStyles);
  const insets = useSafeAreaInsets();
  const [scanning, setScanning] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const last = useRef({ text: "", at: 0 });
  const { scan } = flow;

  const toMatching = () => {
    if (flow.matchCollected()) router.push("/import/codes");
    else setFailure("The codes could not be matched");
  };

  const openScanner = () => {
    flow.clearScan();
    last.current = { text: "", at: 0 };
    setMessage(null);
    setScanning(true);
  };

  const onCode = (text: string): boolean => {
    const now = Date.now();
    if (text === last.current.text && now - last.current.at < SAME_CODE_MS) {
      last.current.at = now;
      return false;
    }
    last.current = { text, at: now };
    if (flow.addScan(text) === "invalid") setMessage("Not an authenticator QR");
    else setMessage(null);
    return false;
  };

  const done = () => {
    setScanning(false);
    toMatching();
  };

  const pickFile = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const result = await flow.chooseAuthenticatorFile();
      if (result.kind === "failed") setFailure(result.text);
      else if (result.kind === "ok") {
        setFailure(null);
        toMatching();
      } else if (result.kind === "protected") {
        setFailure(null);
        router.push("/import/file-password");
      }
    } finally {
      setBusy(false);
    }
  };

  if (failure !== null) {
    return (
      <PageFrame
        title="Authenticator app"
        centered
        onBack={() => setFailure(null)}
        actions={
          <Button
            variant="filled"
            icon="folder"
            label="Choose another file"
            large
            full
            disabled={busy}
            onPress={() => void pickFile()}
          />
        }
      >
        <Body>
          <Result state="failed" title="File not recognised" text={failure} />
        </Body>
      </PageFrame>
    );
  }

  const countLabel = countText(scan.codes, "code", "codes");
  const barText = scan.batch
    ? `QR ${scan.batch.scanned} of ${scan.batch.size} · ${countLabel}`
    : countLabel;

  return (
    <PageFrame title="Authenticator app">
      <Body>
        <OptionCard
          icon="qr"
          title="Scan QR code"
          position="first"
          onPress={openScanner}
        />
        <OptionCard
          icon="folder"
          title="Choose export file"
          position="last"
          onPress={() => void pickFile()}
        />
      </Body>
      <QrScanner
        visible={scanning}
        title="Scan codes"
        onClose={() => setScanning(false)}
        onCode={onCode}
        message={message}
        onMessageDismiss={() => setMessage(null)}
        bar={
          <View
            style={[styles.bar, { marginBottom: Math.max(insets.bottom, 16) }]}
          >
            <Text style={styles.barText} numberOfLines={1}>
              {barText}
            </Text>
            <Button
              variant="filled"
              label="Done"
              disabled={scan.codes === 0}
              onPress={done}
            />
          </View>
        }
      />
    </PageFrame>
  );
}

const makeStyles = ({ colors, radii }: Theme) =>
  StyleSheet.create({
    bar: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 12,
      marginHorizontal: 16,
      paddingVertical: 8,
      paddingLeft: 20,
      paddingRight: 8,
      borderRadius: radii.xl,
      backgroundColor: colors.surfaceContainer,
    },
    barText: {
      ...sans(15, { weight: 500 }),
      flex: 1,
      minWidth: 0,
      color: colors.onSurface,
    },
  });
