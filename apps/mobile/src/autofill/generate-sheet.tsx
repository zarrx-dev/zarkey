import { useCallback, useEffect, useRef, useState } from "react";
import { ScrollView, StyleSheet } from "react-native";
import {
  type AutofillRequest,
  cancelAutofill,
  finishAutofill,
  indexRemember,
  rememberGeneratedPassword,
} from "../../modules/zarkey-keystore";
import { Banner } from "../components/banner";
import { Button } from "../components/button";
import { GeneratorPanel } from "../features/vault/generator-panel";
import { useVault } from "../lib/vault";
import { AutofillSheet } from "./autofill-sheet";
import {
  generatedEntry,
  generatedPath,
  MAX_NAME_TRIES,
  numberedPath,
} from "./generated-entry";

/** How long a save error stays on the sheet before the password is filled and the sheet closes. */
const ERROR_SHOWN_MS = 2200;

/**
 * Generate password over another app's sign-up screen (design 2026-12-07-00). Starts from the saved
 * generator settings and changes nothing there. Use password saves the entry at once from public
 * keys, so nothing here ever asks to unlock, then fills the password into every password field of
 * the request. If the save fails the password is still filled and the failure is shown briefly.
 */
export function GenerateSheet({ request }: { request: AutofillRequest }) {
  const { save, reload } = useVault();
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    reload();
    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
  }, [reload]);

  const onSample = useCallback((next: string) => setPassword(next), []);

  const use = async () => {
    if (!password || busy) return;
    setBusy(true);
    const { targetPath, targetUrl, targetApp, username } = request;
    let savedPath: string | null = null;
    let message: string | null = null;
    if (targetPath && targetUrl) {
      const entry = generatedEntry(password, username, targetUrl, targetApp);
      const base = generatedPath(targetPath, username, new Date());
      for (let attempt = 1; attempt <= MAX_NAME_TRIES; attempt++) {
        const path = numberedPath(base, attempt);
        const result = await save(entry, path, null);
        if (result.ok) {
          savedPath = result.path;
          break;
        }
        if (result.reason !== "exists") {
          message = result.message ?? "Could not save";
          break;
        }
      }
      if (!savedPath && !message) message = "Could not save";
      // Kept as salted hashes only; an unsaved entry is created by the save prompt that follows.
      rememberGeneratedPassword(
        savedPath ?? base,
        password,
        username,
        savedPath !== null,
      );
      if (savedPath && targetApp) {
        try {
          await indexRemember(savedPath, targetApp);
        } catch {
          // The entry is saved; it is suggested again after its next fill.
        }
      }
    }
    const fill = () => {
      try {
        finishAutofill({ password });
      } catch {
        cancelAutofill();
      }
    };
    if (message) {
      setFailure(message);
      timer.current = setTimeout(fill, ERROR_SHOWN_MS);
      return;
    }
    fill();
  };

  return (
    <AutofillSheet title="Generate password" onClose={cancelAutofill}>
      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.body}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        <GeneratorPanel visible onSample={onSample} />
        {failure ? <Banner tone="error" icon="info" title={failure} /> : null}
        <Button
          variant="filled"
          label="Use password"
          large
          full
          disabled={!password || busy}
          onPress={() => void use()}
        />
      </ScrollView>
    </AutofillSheet>
  );
}

const styles = StyleSheet.create({
  scroll: { flexGrow: 0 },
  body: { paddingHorizontal: 16, paddingTop: 8, gap: 12 },
});
