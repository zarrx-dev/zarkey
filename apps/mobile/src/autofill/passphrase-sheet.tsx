import { useState } from "react";
import { StyleSheet, View } from "react-native";
import { Button } from "../components/button";
import { CheckRow } from "../components/check-row";
import { TextField } from "../components/text-field";
import type { UnlockResult } from "../lib/session";
import { AutofillSheet } from "./autofill-sheet";

type PassphraseSheetProps = {
  onSubmit: (passphrase: string, remember: boolean) => Promise<UnlockResult>;
  onBack?: () => void;
  /** Shows the tick box to remember the passphrase behind the fingerprint or screen lock. */
  canRemember: boolean;
  rememberLabel: string;
};

/** The passphrase step of the autofill sheet (design 2026-12-06-17, A. Passphrase in the sheet). */
export function PassphraseSheet({
  onSubmit,
  onBack,
  canRemember,
  rememberLabel,
}: PassphraseSheetProps) {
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
    <AutofillSheet title="Unlock Zarkey" onClose={onBack ?? (() => undefined)}>
      <View style={styles.body}>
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
          <View style={styles.tick}>
            <CheckRow
              plain
              label={rememberLabel}
              checked={remember}
              onChange={setRemember}
            />
          </View>
        ) : null}
        <Button
          label="Unlock"
          variant="filled"
          large
          full
          disabled={!value || busy}
          onPress={() => void submit()}
        />
      </View>
    </AutofillSheet>
  );
}

const styles = StyleSheet.create({
  body: { gap: 16, paddingHorizontal: 24, paddingTop: 8 },
  tick: { marginVertical: -8 },
});
