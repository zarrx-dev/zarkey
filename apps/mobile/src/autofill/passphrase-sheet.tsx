import { useState } from "react";
import { StyleSheet, View } from "react-native";
import { Button } from "../components/button";
import { TextField } from "../components/text-field";
import type { UnlockResult } from "../lib/session";
import { AutofillSheet } from "./autofill-sheet";

type PassphraseSheetProps = {
  onSubmit: (passphrase: string) => Promise<UnlockResult>;
  onBack?: () => void;
};

/** The passphrase step of the autofill sheet (design 2026-12-06-17, A. Passphrase in the sheet). */
export function PassphraseSheet({ onSubmit, onBack }: PassphraseSheetProps) {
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
});
