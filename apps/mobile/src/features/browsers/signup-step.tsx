import {
  GeneratorMode,
  generatePasswordChars,
  generatePasswordWords,
} from "@zarkey/native";
import { useEffect, useState } from "react";
import { ScrollView, StyleSheet, Text, View } from "react-native";
import {
  generatedEntry,
  generatedPath,
  placeholderStamp,
} from "../../autofill/generated-entry";
import { Button } from "../../components/button";
import { SampleCard } from "../../components/sample-card";
import { Sheet } from "../../components/sheet";
import { TextField } from "../../components/text-field";
import { encryptNamesEnabled } from "../../lib/encrypt-names";
import { normalizeEntryPath } from "../../lib/entry-path";
import { readSettings } from "../../lib/files";
import { defaultLoginPath, namedLoginEntry } from "../../lib/save-request";
import { useVault } from "../../lib/vault";
import { sans, type Theme, useStyles } from "../../theme";
import { GeneratorPanel } from "../vault/generator-panel";

/** A new password from the saved generator settings; empty if the settings are out of range. */
function newPassword(): string {
  try {
    const saved = readSettings().generator;
    return saved.mode === GeneratorMode.Words
      ? generatePasswordWords(saved.words)
      : generatePasswordChars(saved.chars);
  } catch {
    return "";
  }
}

export type SignupDone =
  | { kind: "saved"; path: string; sent: boolean }
  | { kind: "failed"; text: string };

type SignupStepProps = {
  host: string;
  /** The username or email typed on the page, if any. */
  initialUsername?: string;
  /** Sends the sealed answer; throws if it did not get through. */
  send: (username: string, password: string) => Promise<void>;
  onBusy: (busy: boolean) => void;
  onDone: (result: SignupDone) => void;
};

/** Step 2 of a sign-up request: the new login (username, path, password), saved then sent. */
export function SignupStep({
  host,
  initialUsername,
  send,
  onBusy,
  onDone,
}: SignupStepProps) {
  const styles = useStyles(makeStyles);
  const { entries, save, reload } = useVault();
  const [username, setUsername] = useState(
    () =>
      initialUsername?.trim() ||
      `new-${placeholderStamp(new Date()).slice(0, 6)}`,
  );
  const [encryptNames] = useState(encryptNamesEnabled);
  const [typedPath, setPath] = useState(() =>
    generatedPath(host, username, new Date()),
  );
  const [pathEdited, setPathEdited] = useState(false);
  // With Encrypt usernames on the path follows what the vault holds, not the username.
  const path =
    encryptNames && !pathEdited
      ? defaultLoginPath(
          host,
          entries.map((e) => e.path),
        )
      : typedPath;
  const [password, setPassword] = useState(newPassword);
  const [options, setOptions] = useState(false);
  const [picked, setPicked] = useState("");
  const [busy, setBusy] = useState(false);
  const [rejected, setRejected] = useState(false);

  useEffect(() => {
    reload();
  }, [reload]);

  const changeUsername = (value: string) => {
    setUsername(value);
    setRejected(false);
    if (!pathEdited)
      setPath(generatedPath(host, value.trim() || null, new Date()));
  };

  const normalized = normalizeEntryPath(path);
  const exists =
    !busy &&
    (rejected ||
      (normalized !== "" &&
        entries.some(
          (e) => e.path.toLowerCase() === normalized.toLowerCase(),
        )));
  const ready = username.trim() !== "" && normalized !== "" && !exists;

  const submit = async () => {
    if (!ready || busy) return;
    setBusy(true);
    onBusy(true);
    const name = username.trim();
    const url = `https://${host}`;
    // Keep the path on screen: the saved entry would otherwise move the suggestion on.
    setPath(path);
    setPathEdited(true);
    const result = await save(
      encryptNames
        ? namedLoginEntry(password, name, url)
        : generatedEntry(password, name, url, null),
      normalized,
      null,
    );
    if (!result.ok) {
      setBusy(false);
      onBusy(false);
      if (result.reason === "exists") setRejected(true);
      else {
        onDone({
          kind: "failed",
          text:
            result.reason === "invalid"
              ? "Enter a name"
              : (result.message ?? "Could not save"),
        });
      }
      return;
    }
    let sent = true;
    try {
      await send(name, password);
    } catch {
      sent = false;
    }
    setPassword("");
    onDone({ kind: "saved", path: result.path, sent });
  };

  return (
    <>
      <ScrollView style={styles.scroll} keyboardShouldPersistTaps="handled">
        <Text style={styles.question}>Save this new login</Text>
        <TextField
          label="Username"
          value={username}
          onChangeText={changeUsername}
          autoCapitalize="none"
          autoCorrect={false}
          returnKeyType="next"
        />
        <TextField
          label="Saved as"
          mono
          value={path}
          onChangeText={(value) => {
            setPath(value);
            setPathEdited(true);
            setRejected(false);
          }}
          autoCapitalize="none"
          autoCorrect={false}
          error={exists ? "Already exists" : undefined}
        />
        <SampleCard text={password}>
          <Button
            variant="text"
            icon="settings"
            label="Options"
            small
            onPress={() => setOptions(true)}
          />
          <Button
            variant="text"
            icon="sync"
            label="Regenerate"
            small
            onPress={() => setPassword(newPassword())}
          />
        </SampleCard>
        <View style={styles.foot}>
          <Button
            variant="filled"
            label="Save and send"
            large
            full
            disabled={!ready || !password || busy}
            onPress={() => void submit()}
          />
        </View>
      </ScrollView>
      <Sheet
        visible={options}
        onClose={() => setOptions(false)}
        title="Password options"
        actions={
          <Button
            variant="filled"
            label="Use password"
            large
            grow
            disabled={!picked}
            onPress={() => {
              setPassword(picked);
              setPicked("");
              setOptions(false);
            }}
          />
        }
      >
        <GeneratorPanel visible={options} onSample={setPicked} />
      </Sheet>
    </>
  );
}

const makeStyles = ({ colors }: Theme) =>
  StyleSheet.create({
    scroll: { flexGrow: 0 },
    question: {
      ...sans(21, { weight: 600, axis: "title", leading: 1.2 }),
      color: colors.onSurface,
    },
    foot: { marginTop: 18 },
  });
