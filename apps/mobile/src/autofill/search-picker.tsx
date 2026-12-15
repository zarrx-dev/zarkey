import { useEffect, useRef, useState } from "react";
import { StyleSheet, View } from "react-native";
import {
  type AutofillRequest,
  cancelAutofill,
  finishAutofill,
  indexRemember,
} from "../../modules/zarkey-keystore";
import { ProgressBar } from "../components/progress-bar";
import { UnlockGate } from "../features/vault/unlock-gate";
import { VaultSearch } from "../features/vault/vault-list";
import { withAppLine } from "../lib/autofill-index";
import { useVault } from "../lib/vault";
import { AutofillSheet } from "./autofill-sheet";
import { copyCodeIfNoField, fillSummary, fillValues } from "./fill-values";
import { PassphraseSheet } from "./passphrase-sheet";

/**
 * Decrypts the picked entry and fills it. For an app (not a web page) the choice is remembered:
 * an `app:` line is added to the entry through the normal save, and the index learns the package
 * with its signing certificate. Rendered only while unlocked.
 */
function FillPicked({
  path,
  request,
}: {
  path: string;
  request: AutofillRequest;
}) {
  const { read, save } = useVault();
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const run = async () => {
      const entry = await read(path);
      const { packageName, webDomain } = request;
      // A web page matches through the path already; only an app needs remembering.
      if (packageName && !webDomain) {
        try {
          const next = withAppLine(entry, packageName);
          if (next) {
            const saved = await save(next, path, path, { awaitPush: true });
            if (!saved.ok) throw new Error("Not saved");
          }
          await indexRemember(path, packageName);
        } catch {
          // Remembering failed; the login is still filled.
        }
      }
      await copyCodeIfNoField(entry, request);
      finishAutofill(fillValues(path, entry), fillSummary(path, entry));
    };
    run().catch(() => cancelAutofill());
  }, [read, save, path, request]);

  return (
    <AutofillSheet title={`Fill in ${request.label}`} onClose={cancelAutofill}>
      <ProgressBar value={55} />
    </AutofillSheet>
  );
}

/**
 * Search Zarkey (design 2026-12-06-16, frame 6): the whole vault, over the app being filled.
 * The list comes from file names only, so it opens without unlocking. Picking an entry asks for
 * the fingerprint or passphrase, then fills it; cancelling that returns to the list.
 */
export function SearchPicker({ request }: { request: AutofillRequest }) {
  const { reload, entries } = useVault();
  const [picked, setPicked] = useState<string | null>(null);

  useEffect(() => {
    reload();
  }, [reload]);

  if (picked !== null) {
    return (
      <UnlockGate
        onBack={() => setPicked(null)}
        waiting={<View style={styles.clear} />}
        renderPrompt={(props) => <PassphraseSheet {...props} />}
      >
        <FillPicked path={picked} request={request} />
      </UnlockGate>
    );
  }

  return (
    <AutofillSheet
      tall
      title={`Fill in ${request.label}`}
      onClose={cancelAutofill}
    >
      <View style={styles.bar} />
      <VaultSearch
        entries={entries}
        onClose={cancelAutofill}
        onOpen={setPicked}
      />
    </AutofillSheet>
  );
}

const styles = StyleSheet.create({
  bar: { height: 8 },
  clear: { flex: 1 },
});
