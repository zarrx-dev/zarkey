import { useCallback, useEffect, useRef, useState } from "react";
import { ScrollView, StyleSheet, View } from "react-native";
import {
  type AutofillRequest,
  cancelAutofill,
  finishAutofill,
  indexRemember,
  rememberGeneratedPassword,
} from "../../modules/zarkey-keystore";
import { Banner } from "../components/banner";
import { Button } from "../components/button";
import { TextField } from "../components/text-field";
import { GeneratorPanel } from "../features/vault/generator-panel";
import { defaultName } from "../lib/default-name";
import { encryptNamesEnabled } from "../lib/encrypt-names";
import { normalizeEntryPath } from "../lib/entry-path";
import { joinPath } from "../lib/entry-type";
import { namedLoginEntry } from "../lib/save-request";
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
 * With Encrypt usernames on there is also a Name (design 2026-12-29-07), and the username goes
 * inside.
 */
export function GenerateSheet({ request }: { request: AutofillRequest }) {
  const { entries, save, reload } = useVault();
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [encryptNames] = useState(encryptNamesEnabled);
  /** Null while the name is the suggested one. */
  const [typedName, setTypedName] = useState<string | null>(null);
  /** The typed name that saving found taken. */
  const [takenName, setTakenName] = useState<string | null>(null);
  /** The name being saved, kept on screen while the list moves the suggestion on. */
  const [savingName, setSavingName] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    reload();
    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
  }, [reload]);

  const onSample = useCallback((next: string) => setPassword(next), []);

  const named = encryptNames && !!request.targetPath && !!request.targetUrl;
  const folder = normalizeEntryPath(request.targetPath ?? "");
  const paths = entries.map((e) => e.path);
  const name = savingName ?? typedName ?? defaultName("login", folder, paths);
  const typedPath = joinPath(folder, typedName ?? "").toLowerCase();
  const exists =
    savingName === null &&
    typedName !== null &&
    typedName.trim() !== "" &&
    (typedName === takenName ||
      paths.some((path) => path.toLowerCase() === typedPath));
  const slash = name.includes("/");
  const nameReady = !named || (name.trim() !== "" && !slash && !exists);

  const use = async () => {
    if (!password || busy || !nameReady) return;
    setBusy(true);
    const { targetPath, targetUrl, targetApp, username } = request;
    let savedPath: string | null = null;
    let message: string | null = null;
    if (targetPath && targetUrl) {
      const entry = named
        ? namedLoginEntry(password, username ?? "", targetUrl, targetApp)
        : generatedEntry(password, username, targetUrl, targetApp);
      let base = named
        ? joinPath(folder, name)
        : generatedPath(targetPath, username, new Date());
      // Names found taken that the list did not have yet.
      const taken = [...paths];
      if (named) setSavingName(name);
      for (let attempt = 1; attempt <= MAX_NAME_TRIES; attempt++) {
        let path = base;
        if (!named) path = numberedPath(base, attempt);
        else if (typedName === null) {
          path = joinPath(folder, defaultName("login", folder, taken));
          base = path;
          setSavingName(path.split("/").at(-1) ?? name);
        }
        const result = await save(entry, path, null);
        if (result.ok) {
          savedPath = result.path;
          break;
        }
        if (result.reason !== "exists") {
          message = result.message ?? "Could not save";
          break;
        }
        // A typed name is never changed: the user picks another one.
        if (named && typedName !== null) {
          setTakenName(typedName);
          setSavingName(null);
          setBusy(false);
          return;
        }
        taken.push(path);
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
        {named ? (
          <View style={styles.name}>
            <TextField
              label="Name"
              value={name}
              keyboardType="visible-password"
              autoCapitalize="none"
              autoCorrect={false}
              editable={!busy}
              error={
                exists
                  ? "Already exists"
                  : slash
                    ? "Cannot contain a slash"
                    : undefined
              }
              onChangeText={setTypedName}
            />
          </View>
        ) : null}
        <GeneratorPanel visible onSample={onSample} />
        {failure ? <Banner tone="error" icon="info" title={failure} /> : null}
        <Button
          variant="filled"
          label="Use password"
          large
          full
          disabled={!password || busy || !nameReady}
          onPress={() => void use()}
        />
      </ScrollView>
    </AutofillSheet>
  );
}

const styles = StyleSheet.create({
  scroll: { flexGrow: 0 },
  body: { paddingHorizontal: 16, paddingTop: 8, gap: 12 },
  // The field brings its own top margin; the sheet's padding is enough here.
  name: { marginTop: -14 },
});
