import { useRouter } from "expo-router";
import { useEffect, useState } from "react";
import { StyleSheet, View } from "react-native";
import { Button } from "../../components/button";
import { Result } from "../../components/result";
import { Snackbar } from "../../components/snackbar";
import { StepHead } from "../../components/step-head";
import { TextField } from "../../components/text-field";
import { changeKeysPassphrase } from "../../lib/change-passphrase";
import { useSession } from "../../lib/session";
import { gap } from "../../theme";
import { MIN_PASSPHRASE, shortPassphraseError } from "../setup/setup-logic";
import { UnlockGate } from "../vault/unlock-gate";
import { PageFrame } from "./page-frame";

/** Change passphrase (design 2026-12-06-13): re-protects this phone's key and every other key. */
export function ChangePassphraseScreen() {
  const router = useRouter();
  return (
    <UnlockGate onBack={() => router.back()}>
      <ChangePassphraseFlow />
    </UnlockGate>
  );
}

function ChangePassphraseFlow() {
  const router = useRouter();
  const session = useSession();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [showCurrent, setShowCurrent] = useState(false);
  const [showNext, setShowNext] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [currentError, setCurrentError] = useState<string | undefined>();
  const [nextError, setNextError] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);
  const [changed, setChanged] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  // Passphrases are not kept once the screen is left.
  useEffect(
    () => () => {
      setCurrent("");
      setNext("");
      setConfirm("");
    },
    [],
  );

  const mismatch = confirm.length > 0 && next !== confirm;
  const canSubmit =
    current.length > 0 &&
    next.length >= MIN_PASSPHRASE &&
    next === confirm &&
    !busy;

  const submit = async () => {
    if (!canSubmit) return;
    setBusy(true);
    setCurrentError(undefined);
    setNextError(undefined);
    try {
      const result = await changeKeysPassphrase(current, next);
      if (result === "wrong") {
        setCurrentError("Wrong passphrase");
        return;
      }
      if (result === "same") {
        setNextError("Same as the current passphrase");
        return;
      }
      if (result === "error") {
        setMessage("Could not change the passphrase");
        return;
      }
      await session.replacePassphrase(next);
      setCurrent("");
      setNext("");
      setConfirm("");
      setChanged(true);
    } finally {
      setBusy(false);
    }
  };

  const eye = (shown: boolean, toggle: () => void, label: string) => ({
    icon: shown ? ("eye-off" as const) : ("eye" as const),
    label: shown ? `Hide ${label}` : `Show ${label}`,
    onPress: toggle,
  });

  if (changed) {
    return (
      <PageFrame
        title="Change passphrase"
        centered
        actions={
          <>
            <Button
              variant="tonal"
              icon="download"
              label="Export key again"
              large
              full
              onPress={() => router.push("/settings/export-key")}
            />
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
          <Result state="ok" title="Passphrase changed" />
        </View>
      </PageFrame>
    );
  }

  return (
    <PageFrame
      title="Change passphrase"
      actions={
        <Button
          variant="filled"
          label="Change passphrase"
          large
          full
          disabled={!canSubmit}
          onPress={() => void submit()}
        />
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
        <StepHead icon="shield" title="Change passphrase" />
        <TextField
          label="Current passphrase"
          value={current}
          onChangeText={(text) => {
            setCurrent(text);
            setCurrentError(undefined);
          }}
          secureTextEntry={!showCurrent}
          autoFocus
          autoCapitalize="none"
          autoCorrect={false}
          error={currentError}
          trailing={eye(
            showCurrent,
            () => setShowCurrent((shown) => !shown),
            "current passphrase",
          )}
        />
        <TextField
          label="New passphrase"
          value={next}
          onChangeText={(text) => {
            setNext(text);
            setNextError(undefined);
          }}
          secureTextEntry={!showNext}
          autoCapitalize="none"
          autoCorrect={false}
          error={nextError ?? shortPassphraseError(next)}
          trailing={eye(
            showNext,
            () => setShowNext((shown) => !shown),
            "new passphrase",
          )}
        />
        <TextField
          label="Confirm passphrase"
          value={confirm}
          onChangeText={setConfirm}
          secureTextEntry={!showConfirm}
          autoCapitalize="none"
          autoCorrect={false}
          onSubmitEditing={() => void submit()}
          error={mismatch ? "Passphrases do not match" : undefined}
          trailing={eye(
            showConfirm,
            () => setShowConfirm((shown) => !shown),
            "confirmation",
          )}
        />
      </View>
    </PageFrame>
  );
}

const styles = StyleSheet.create({
  stack: { gap: 0, paddingHorizontal: gap.g4 },
});
