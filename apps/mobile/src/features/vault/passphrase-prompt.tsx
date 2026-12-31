import { useState } from "react";
import { KeyboardAvoidingView, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Button } from "../../components/button";
import { CheckRow } from "../../components/check-row";
import { Screen } from "../../components/screen";
import { SiteTile } from "../../components/site-tile";
import { TextField } from "../../components/text-field";
import { TopBar } from "../../components/top-bar";
import { useBlockAutoOpen } from "../../lib/auto-open-guard";
import type { UnlockResult } from "../../lib/session";
import { sans, type Theme, useStyles } from "../../theme";

type PassphrasePromptProps = {
  onSubmit: (passphrase: string, remember: boolean) => Promise<UnlockResult>;
  onBack?: () => void;
  /** Shows the tick box to remember the passphrase behind the fingerprint or screen lock. */
  canRemember: boolean;
  rememberLabel: string;
};

/** Passphrase screen (design 15): shown when the passphrase is needed. */
export function PassphrasePrompt({
  onSubmit,
  onBack,
  canRemember,
  rememberLabel,
}: PassphrasePromptProps) {
  const [remember, setRemember] = useState(false);
  const styles = useStyles(makeStyles);
  const insets = useSafeAreaInsets();
  const [value, setValue] = useState("");
  const [shown, setShown] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);
  useBlockAutoOpen();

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
    <Screen>
      {onBack ? <TopBar onBack={onBack} /> : null}
      <KeyboardAvoidingView behavior="padding" style={styles.flex}>
        <View style={styles.center}>
          <SiteTile kind="key" size="xl" />
          <Text accessibilityRole="header" style={styles.title}>
            Enter your passphrase
          </Text>
          <View style={styles.field}>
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
          </View>
        </View>
        <View style={[styles.actions, { paddingBottom: 16 + insets.bottom }]}>
          {/* With the button, so it stays above the keyboard. */}
          {canRemember ? (
            <CheckRow
              plain
              label={rememberLabel}
              checked={remember}
              onChange={setRemember}
            />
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
      </KeyboardAvoidingView>
    </Screen>
  );
}

const makeStyles = ({ colors }: Theme) =>
  StyleSheet.create({
    flex: { flex: 1 },
    center: {
      flex: 1,
      alignItems: "center",
      justifyContent: "center",
      gap: 16,
      paddingHorizontal: 24,
    },
    title: {
      ...sans(32, { weight: 600, axis: "display", tracking: -0.015 }),
      color: colors.onSurface,
      textAlign: "center",
    },
    field: { alignSelf: "stretch" },
    actions: { paddingHorizontal: 16, paddingTop: 8, gap: 8 },
  });
