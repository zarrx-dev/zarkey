import { Redirect, useRouter } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { StyleSheet, View } from "react-native";
import { Button } from "../../components/button";
import { Result } from "../../components/result";
import { StepHead } from "../../components/step-head";
import { TextField } from "../../components/text-field";
import { gap } from "../../theme";
import { Body, PageFrame } from "../settings/page-frame";
import { type OpenResult, useImport } from "./import-flow";

/** File password: the password of a protected export (design 2026-12-19-03). */
export function FilePasswordScreen() {
  const router = useRouter();
  const flow = useImport();
  const [password, setPassword] = useState("");
  const [show, setShow] = useState(false);
  const [wrong, setWrong] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  // Set once a file opened, so the screen does not bounce away while the next one slides in.
  const opened = useRef(false);
  const { discardPending, pendingFile } = flow;

  // The file bytes and the typed password never outlive this screen.
  useEffect(
    () => () => {
      discardPending();
    },
    [discardPending],
  );

  if (!pendingFile && !opened.current) return <Redirect href="/import" />;

  const go = (result: OpenResult) => {
    if (result === "passwords") {
      opened.current = true;
      setPassword("");
      router.replace("/import/preview");
    } else if (result === "codes") {
      opened.current = true;
      setPassword("");
      if (flow.matchCollected()) router.replace("/import/codes");
      else setFailure("The codes could not be matched");
    } else if (result === "wrong-password") {
      setWrong(true);
    } else if (result === "unrecognised") {
      setFailure(
        pendingFile?.flow === "codes"
          ? "Not a supported export"
          : "No known header row",
      );
    } else {
      setFailure("The file could not be read");
    }
  };

  const open = async () => {
    if (busy || password === "") return;
    setBusy(true);
    setWrong(false);
    try {
      go(await flow.openProtected(password));
    } finally {
      setBusy(false);
    }
  };

  const pickAnother = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const again =
        pendingFile?.origin === "codes"
          ? flow.chooseAuthenticatorFile
          : flow.choosePasswordFile;
      const result = await again();
      if (result.kind === "failed") setFailure(result.text);
      else if (result.kind === "protected") {
        setFailure(null);
        setPassword("");
        setWrong(false);
      } else if (result.kind === "ok") {
        setFailure(null);
        opened.current = true;
        if (pendingFile?.origin === "codes") {
          if (flow.matchCollected()) router.replace("/import/codes");
        } else router.replace("/import/preview");
      }
    } finally {
      setBusy(false);
    }
  };

  if (failure !== null) {
    return (
      <PageFrame
        title="Import"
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
            onPress={() => void pickAnother()}
          />
        }
      >
        <Body>
          <Result state="failed" title="File not recognised" text={failure} />
        </Body>
      </PageFrame>
    );
  }

  return (
    <PageFrame
      title="Import"
      actions={
        <Button
          variant="filled"
          label="Open"
          large
          full
          busy={busy}
          disabled={password === ""}
          onPress={() => void open()}
        />
      }
    >
      <Body>
        <View style={styles.stack}>
          <StepHead icon="lock" title="File password" />
          <TextField
            label="File"
            value={flow.fileName}
            icon="note"
            mono
            editable={false}
          />
          <TextField
            label="Password"
            value={password}
            onChangeText={(text) => {
              setPassword(text);
              setWrong(false);
            }}
            secureTextEntry={!show}
            autoFocus
            autoCapitalize="none"
            autoCorrect={false}
            returnKeyType="done"
            onSubmitEditing={() => void open()}
            error={wrong ? "Wrong password" : undefined}
            trailing={{
              icon: show ? "eye-off" : "eye",
              label: show ? "Hide password" : "Show password",
              onPress: () => setShow((value) => !value),
            }}
          />
        </View>
      </Body>
    </PageFrame>
  );
}

const styles = StyleSheet.create({
  stack: { gap: gap.g3 },
});
