import { minimalPublicKeyArmored } from "@zarkey/native";
import { useRouter } from "expo-router";
import { useEffect, useMemo, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import QRCode from "react-native-qrcode-svg";
import { Button } from "../../components/button";
import { Chip } from "../../components/chip";
import { OptionCard } from "../../components/option-card";
import { loadRemote, pullRemote } from "../../lib/git-sync";
import { lightColors, sans, type Theme, useStyles } from "../../theme";
import { type PhoneKey, readPhoneKey } from "../settings/keys-data";
import { SetupFrame } from "./setup-frame";
import { shortCode, storeIncludes } from "./setup-logic";

const POLL_MS = 5000;
// A QR code at level L holds at most about 2953 bytes.
const QR_MAX_CHARS = 2900;

/** The phone key trimmed to what another device needs, or null when it still will not fit. */
function qrKeyValue(publicKey: string): string | null {
  try {
    const trimmed = minimalPublicKeyArmored(publicKey);
    return trimmed.length > QR_MAX_CHARS ? null : trimmed;
  } catch {
    return null;
  }
}

/** Method choice for adding this phone to the store (design 06). */
export function AddPhoneScreen() {
  const router = useRouter();
  const [hasRemote, setHasRemote] = useState(false);

  useEffect(() => {
    void loadRemote()
      .then((remote) => setHasRemote(remote !== null))
      .catch(() => setHasRemote(false));
  }, []);

  return (
    <SetupFrame title="Add this phone to your store">
      <OptionCard
        icon="key"
        title="Import a software key"
        position={hasRemote ? "first" : "only"}
        onPress={() => router.push("/setup/phone-key?mode=clone&start=import")}
      />
      {hasRemote ? (
        <OptionCard
          icon="laptop"
          title="From another device"
          position="last"
          onPress={() => router.push("/setup/add-device")}
        />
      ) : null}
    </SetupFrame>
  );
}

/** Shows this phone's public key as a QR code and waits until the store lists it (design 06). */
export function AddDeviceScreen() {
  const router = useRouter();
  const styles = useStyles(makeStyles);
  const [phone] = useState<PhoneKey | null>(readPhoneKey);
  const [problem, setProblem] = useState(false);
  const qrValue = useMemo(
    () => (phone ? qrKeyValue(phone.publicKey) : null),
    [phone],
  );

  useEffect(() => {
    if (!phone) return;
    let stopped = false;
    let running = false;
    const check = async () => {
      if (running || stopped) return;
      running = true;
      try {
        const remote = await loadRemote();
        if (remote) await pullRemote(remote);
        if (stopped) return;
        setProblem(false);
        if (storeIncludes(phone.publicKey)) {
          stopped = true;
          router.replace("/setup/done?kind=added");
        }
      } catch {
        if (!stopped) setProblem(true);
      } finally {
        running = false;
      }
    };
    void check();
    const timer = setInterval(() => void check(), POLL_MS);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [phone, router]);

  return (
    <SetupFrame
      title="From another device"
      centered
      actions={
        <Button
          variant="outlined"
          label="Cancel"
          large
          full
          onPress={() => router.back()}
        />
      }
    >
      {phone ? (
        <View style={styles.center}>
          {qrValue ? (
            <View style={styles.qr}>
              <QRCode
                value={qrValue}
                size={240}
                ecl="L"
                color={lightColors.onSurface}
                backgroundColor={lightColors.surface}
              />
            </View>
          ) : (
            <View style={styles.chipCenter}>
              <Chip
                icon="alert"
                tone="error"
                label="This key is too large for a QR code"
              />
            </View>
          )}
          <Text style={styles.code}>{shortCode(phone.fingerprint)}</Text>
          <View style={styles.chipCenter}>
            <Chip
              icon={problem ? "alert" : "sync"}
              tone={problem ? "error" : "default"}
              label={problem ? "Could not reach the remote" : "Waiting"}
            />
          </View>
        </View>
      ) : null}
    </SetupFrame>
  );
}

const makeStyles = ({ colors, radii }: Theme) =>
  StyleSheet.create({
    center: { alignItems: "center", gap: 20 },
    // Chip sets alignSelf: flex-start, so it is centred through a shrink-wrapped parent.
    chipCenter: { alignSelf: "center" },
    qr: {
      padding: 16,
      borderRadius: radii.xl,
      backgroundColor: lightColors.surface,
    },
    code: {
      ...sans(40, { weight: 700, axis: "display", tracking: 0.04 }),
      color: colors.onSurface,
    },
  });
