import { useEffect, useMemo, useRef } from "react";
import { StyleSheet, View } from "react-native";
import {
  type AutofillRequest,
  cancelAutofill,
  finishAutofill,
  getAutofillRequest,
  openSaveForm,
} from "../../modules/zarkey-keystore";
import { UnlockGate } from "../features/vault/unlock-gate";
import { directoryExists, fileExists } from "../lib/files";
import { appPaths } from "../lib/paths";
import { useVault } from "../lib/vault";
import {
  copyCodeAfterFill,
  currentCode,
  fillSummary,
  fillValues,
} from "./fill-values";
import { GenerateSheet } from "./generate-sheet";
import { PassphraseSheet } from "./passphrase-sheet";
import { type SaveLoginFailure, saveLoginInBackground } from "./save-login";
import { SearchPicker } from "./search-picker";
import { updateGeneratedEntry } from "./update-generated";

/** Nothing drawn: the app being filled stays visible behind the fingerprint prompt. */
function Clear() {
  return <View style={styles.clear} />;
}

/**
 * Decrypts the one entry the user picked in the suggestions and hands it to Android: its login
 * and password, or in one-time-code mode only the current code.
 */
function FillEntry({ request }: { request: AutofillRequest }) {
  const { read } = useVault();
  const started = useRef(false);
  const { path, mode } = request;

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    if (!path) {
      cancelAutofill();
      return;
    }
    const run = async () => {
      const entry = await read(path);
      if (mode === "otp") {
        const code = currentCode(entry);
        if (code === null) throw new Error("No code");
        finishAutofill({ oneTimeCode: code }, fillSummary(path, entry));
        return;
      }
      // Copied before the activity closes, while the app is still in front.
      await copyCodeAfterFill(entry, request);
      finishAutofill(fillValues(path, entry), fillSummary(path, entry));
    };
    run().catch(() => cancelAutofill());
  }, [read, path, mode, request]);

  return <Clear />;
}

/** Closes after a background save, or opens the prefilled form with the reason it failed. */
function closeOrOpenForm(saving: Promise<SaveLoginFailure | null>): void {
  void saving
    .then((failure) => {
      if (failure === null) cancelAutofill();
      else openSaveForm(failure);
    })
    .catch(() => cancelAutofill());
}

/**
 * Save to Zarkey, answered here instead of in the app's own screen so nothing visible appears: the
 * login is saved (or the generated entry corrected) from public keys, a toast says so and the
 * activity closes. When a login cannot be saved the prefilled New entry form opens in the app.
 */
function BackgroundSave({ request }: { request: AutofillRequest }) {
  const { save, reload } = useVault();
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const {
      mode,
      savePath,
      saveUrl,
      saveApp,
      saveUsername,
      savePassword,
      generatedId,
      generatedPath,
    } = request;
    // Without a store and a key there is nothing to save into.
    if (
      !savePath ||
      !saveUrl ||
      !savePassword ||
      !directoryExists(appPaths.store) ||
      !fileExists(appPaths.phoneSecretKey)
    ) {
      cancelAutofill();
      return;
    }
    if (mode === "updateGenerated") {
      if (!generatedId || !generatedPath) {
        cancelAutofill();
        return;
      }
      closeOrOpenForm(
        updateGeneratedEntry(
          {
            kind: "updateGenerated",
            recordId: generatedId,
            currentPath: generatedPath,
            path: savePath,
            url: saveUrl,
            appPackage: saveApp,
            username: saveUsername,
            password: savePassword,
          },
          save,
          reload,
        ),
      );
      return;
    }
    closeOrOpenForm(
      saveLoginInBackground(
        {
          kind: "save",
          path: savePath,
          url: saveUrl,
          appPackage: saveApp,
          username: saveUsername,
          password: savePassword,
        },
        save,
      ),
    );
  }, [request, save, reload]);

  return <Clear />;
}

/**
 * Root of the autofill activity. Decrypting asks for the fingerprint or passphrase, because this
 * tree has its own session even while the app's main one is unlocked. Only the search list opens
 * first.
 */
export function AutofillFlow() {
  const request = useMemo(() => getAutofillRequest(), []);

  useEffect(() => {
    if (!request) cancelAutofill();
  }, [request]);

  if (!request) return <Clear />;
  // The search list needs only file names; it asks for unlock after an entry is picked.
  if (request.mode === "search") return <SearchPicker request={request} />;
  // A new password is saved from public keys only: no unlock anywhere in this mode.
  if (request.mode === "generate") return <GenerateSheet request={request} />;
  // Save to Zarkey: saved in the background, no screen and no unlock.
  if (request.mode === "saveLogin" || request.mode === "updateGenerated") {
    return <BackgroundSave request={request} />;
  }
  return (
    <UnlockGate
      onBack={cancelAutofill}
      waiting={<Clear />}
      renderPrompt={(props) => <PassphraseSheet {...props} />}
    >
      <FillEntry request={request} />
    </UnlockGate>
  );
}

const styles = StyleSheet.create({
  clear: { flex: 1 },
});
