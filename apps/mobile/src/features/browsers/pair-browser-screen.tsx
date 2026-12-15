import {
  type Envelope,
  parsePairingQr,
  phoneAcceptPairing,
  phoneOpenOffer,
} from "@zarkey/protocol";
import * as Device from "expo-device";
import { useRouter } from "expo-router";
import { type ReactNode, useRef, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { Button } from "../../components/button";
import { DurationField } from "../../components/duration-field";
import { Result } from "../../components/result";
import { StepHead } from "../../components/step-head";
import { TextField } from "../../components/text-field";
import {
  BROWSER_NAME_MAX,
  clientFields,
  renameBrowser,
  saveBrowser,
  setBrowserEndTime,
} from "../../lib/browsers";
import {
  DEFAULT_PAIRING_TIME,
  endTimeFor,
  type PairingTime,
  pairingTimes,
} from "../../lib/pairing-time";
import { syncPushRegistrations } from "../../lib/push";
import {
  fetchHello,
  postPhoneMessage,
  RelayRequestError,
} from "../../lib/relay-client";
import { mono, sans, type Theme, useStyles } from "../../theme";
import { isDevVariant } from "../settings/app-info";
import { SetupFrame } from "../setup/setup-frame";
import { QrScanner } from "../vault/qr-scanner";

type Opened = ReturnType<typeof phoneOpenOffer>;

type Stage =
  | { name: "scan" }
  | { name: "opening" }
  | { name: "confirm"; opened: Opened }
  | { name: "pairing"; opened: Opened }
  | { name: "paired"; rid: string }
  | { name: "failed"; message: string; back: Stage };

const TITLE = "Pair a browser";
const TIMES = pairingTimes(isDevVariant());

function messageOf(error: unknown): string {
  if (error instanceof RelayRequestError) return error.message;
  return "Could not pair this browser";
}

/** Scans the QR code the browser extension shows, confirms its code, then pairs. */
export function PairBrowserScreen() {
  const router = useRouter();
  const styles = useStyles(makeStyles);
  const [stage, setStage] = useState<Stage>({ name: "scan" });
  const [name, setName] = useState("");
  const [time, setTime] = useState<PairingTime>(DEFAULT_PAIRING_TIME);
  const [saving, setSaving] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);
  const busy = useRef(false);

  const leave = () => router.back();

  const finish = async (rid: string) => {
    setSaving(true);
    setSaveFailed(false);
    renameBrowser(rid, name);
    const result = await setBrowserEndTime(rid, endTimeFor(time, Date.now()));
    setSaving(false);
    // An older pairing without a phone token keeps the end time it was made with.
    if (result === "failed") setSaveFailed(true);
    else leave();
  };

  // Codes that are not pairing codes are ignored, as the add-device scanner does.
  // The scanner plays its read animation, then runs the returned step.
  const onCode = (text: string): boolean | (() => void) => {
    if (!text.startsWith("zarkey-pair:")) return false;
    let relayUrl: string;
    let channel: string;
    try {
      const offer = parsePairingQr(text);
      relayUrl = offer.relayUrl;
      channel = offer.c;
    } catch {
      return false;
    }
    return () => {
      if (busy.current) return;
      busy.current = true;
      setStage({ name: "opening" });
      void (async () => {
        try {
          const hello: Envelope = await fetchHello(relayUrl, channel);
          setStage({ name: "confirm", opened: phoneOpenOffer(text, hello) });
        } catch (error) {
          setStage({
            name: "failed",
            message:
              error instanceof RelayRequestError
                ? error.message
                : "This is not a valid Zarkey code",
            back: { name: "scan" },
          });
        } finally {
          busy.current = false;
        }
      })();
    };
  };

  const pair = async (opened: Opened) => {
    if (busy.current) return;
    busy.current = true;
    setStage({ name: "pairing", opened });
    try {
      // No push token yet: it is registered with the relay in a later step.
      const accepted = phoneAcceptPairing(
        opened,
        Device.modelName ?? "this phone",
        "",
        endTimeFor(DEFAULT_PAIRING_TIME, Date.now()),
      );
      await postPhoneMessage(opened.offer.relayUrl, {
        c: opened.offer.c,
        env: accepted.phoneMessage,
      });
      const { record, registration } = accepted;
      await saveBrowser(
        {
          rid: record.rid,
          browserName: record.browserName,
          originalName: record.browserName,
          ...clientFields(record.client),
          relayUrl: opened.offer.relayUrl,
          pairedAt: Date.now(),
          ePk: record.ePk,
          tokenHash: registration.tokenHash,
          registered: false,
          expiresAt: registration.expiresAt,
          phoneTokenHash: registration.phoneTokenHash,
        },
        { pairKey: record.pairKey, t: record.t, pt: record.pt },
      );
      setName(record.browserName);
      setStage({ name: "paired", rid: record.rid });
      // Asks for the notification permission now, then registers the push token.
      void syncPushRegistrations(true);
    } catch (error) {
      setStage({
        name: "failed",
        message: messageOf(error),
        back: { name: "confirm", opened },
      });
    } finally {
      busy.current = false;
    }
  };

  let body: ReactNode;
  if (stage.name === "confirm") {
    const { opened } = stage;
    body = (
      <SetupFrame
        title={TITLE}
        onBack={() => setStage({ name: "scan" })}
        centered
        actions={
          <>
            <Button
              variant="filled"
              label="Pair"
              large
              full
              onPress={() => void pair(opened)}
            />
            <Button
              variant="outlined"
              label="Cancel"
              large
              full
              onPress={leave}
            />
          </>
        }
      >
        <StepHead icon="laptop" title={opened.browserName} />
        <View style={styles.codeBox}>
          <Text style={styles.code} accessibilityLabel={`Code ${opened.code}`}>
            {opened.code}
          </Text>
        </View>
      </SetupFrame>
    );
  } else if (stage.name === "opening" || stage.name === "pairing") {
    body = (
      <SetupFrame title={TITLE} onBack={() => undefined} centered>
        <Result
          state="working"
          title={stage.name === "opening" ? "Opening" : "Pairing"}
        />
      </SetupFrame>
    );
  } else if (stage.name === "paired") {
    body = (
      <SetupFrame
        title={TITLE}
        onBack={leave}
        centered
        actions={
          <Button
            variant="filled"
            label="Done"
            large
            full
            disabled={saving}
            onPress={() => void finish(stage.rid)}
          />
        }
      >
        <Result state="ok" title="Paired" />
        <TextField
          label="Name"
          value={name}
          maxLength={BROWSER_NAME_MAX}
          returnKeyType="done"
          onChangeText={setName}
        />
        <DurationField
          label="Unpair after"
          options={TIMES.map((t) => t.label)}
          selected={time.label}
          onSelect={(label) =>
            setTime(TIMES.find((t) => t.label === label) ?? time)
          }
        />
        {saveFailed ? (
          <Text style={styles.error}>Could not set the end time</Text>
        ) : null}
      </SetupFrame>
    );
  } else if (stage.name === "failed") {
    const { back } = stage;
    body = (
      <SetupFrame
        title={TITLE}
        onBack={leave}
        centered
        actions={
          <>
            <Button
              variant="filled"
              label={back.name === "scan" ? "Scan again" : "Try again"}
              large
              full
              onPress={() => setStage(back)}
            />
            <Button variant="text" label="Cancel" large full onPress={leave} />
          </>
        }
      >
        <Result state="failed" title="Could not pair" text={stage.message} />
      </SetupFrame>
    );
  } else {
    body = <QrScanner visible title={TITLE} onClose={leave} onCode={onCode} />;
  }

  return body;
}

const makeStyles = ({ colors, radii }: Theme) =>
  StyleSheet.create({
    codeBox: {
      paddingVertical: 16,
      paddingHorizontal: 20,
      borderRadius: radii.lg,
      backgroundColor: colors.surfaceContainer,
    },
    code: {
      ...mono(36, { weight: 500, tracking: 0.14, leading: 1.1 }),
      textAlign: "center",
      color: colors.onSurface,
    },
    error: {
      ...sans(13.5, { weight: 500 }),
      marginHorizontal: 16,
      color: colors.errorText,
    },
  });
