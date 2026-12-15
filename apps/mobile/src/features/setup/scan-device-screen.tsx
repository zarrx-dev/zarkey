import {
  isStoreRecipient,
  publicKeyFingerprint,
  publicKeyUserId,
  readGpgId,
  reencryptAll,
  savePublicKey,
  writeGpgId,
} from "@zarkey/native";
import { useRouter } from "expo-router";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { Button } from "../../components/button";
import { CodeBlock } from "../../components/code-block";
import { Group } from "../../components/group";
import { ProgressPanel } from "../../components/progress-panel";
import { Result } from "../../components/result";
import { SettingRow } from "../../components/setting-row";
import {
  describeError,
  loadRemote,
  pullRemote,
  pushRemote,
} from "../../lib/git-sync";
import { appPaths } from "../../lib/paths";
import { useSession } from "../../lib/session";
import { addTrusted, trustedFingerprints } from "../../lib/trusted-keys";
import { useVault } from "../../lib/vault";
import { groupFingerprint } from "../settings/format";
import { readPhoneKey } from "../settings/keys-data";
import { QrScanner } from "../vault/qr-scanner";
import { UnlockGate } from "../vault/unlock-gate";
import { SetupFrame } from "./setup-frame";
import { shortCode } from "./setup-logic";

type Found = { publicKey: string; fingerprint: string; userId?: string };

type Stage =
  | { name: "scan" }
  | { name: "review" }
  | { name: "unlock" }
  | { name: "working"; done: number; total: number }
  | { name: "done"; failed: number }
  | { name: "failed"; message: string };

/** Runs `onRun` once, when it first appears (after the unlock step let it through). */
function RunOnce({ onRun }: { onRun: () => void }) {
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    onRun();
  }, [onRun]);
  return null;
}

/** Reads another device's QR code and adds its key as a recipient of the store. */
export function ScanDeviceScreen() {
  const router = useRouter();
  const session = useSession();
  const vault = useVault();
  const [stage, setStage] = useState<Stage>({ name: "scan" });
  const [found, setFound] = useState<Found | null>(null);

  const leave = () => router.back();

  // The scanner plays its read animation, then runs the returned step.
  const onCode = (text: string): boolean | (() => void) => {
    if (!text.includes("BEGIN PGP PUBLIC KEY BLOCK")) return false;
    try {
      const fingerprint = publicKeyFingerprint(text);
      const own = readPhoneKey();
      if (own && own.fingerprint.toUpperCase() === fingerprint.toUpperCase()) {
        return false;
      }
      const userId = publicKeyUserId(text);
      return () => {
        setFound({ publicKey: text, fingerprint, userId });
        setStage({ name: "review" });
      };
    } catch {
      return false;
    }
  };

  const add = async () => {
    if (!found) return;
    const passphrase = session.getPassphrase();
    if (passphrase === null) {
      // Unlock only now, when the entries must be decrypted.
      setStage({ name: "unlock" });
      return;
    }
    setStage({ name: "working", done: 0, total: 0 });
    try {
      const remote = await loadRemote();
      if (remote) await pullRemote(remote);
      const fingerprint = savePublicKey(appPaths.store, found.publicKey);
      if (!isStoreRecipient(appPaths.store, found.publicKey)) {
        writeGpgId(appPaths.store, "", [
          ...readGpgId(appPaths.store, ""),
          fingerprint,
        ]);
      }
      // The owner adds this key on this phone, so it is trusted before it is used.
      addTrusted(fingerprint);
      const report = await reencryptAll(
        appPaths.store,
        await session.readSecretKey(),
        passphrase,
        trustedFingerprints(),
        {
          onProgress: (done, total) =>
            setStage({ name: "working", done, total }),
        },
      );
      if (remote) await pushRemote(remote, "Add device");
      vault.reload();
      setStage({ name: "done", failed: report.failed.length });
    } catch (error) {
      setStage({ name: "failed", message: describeError(error) });
    }
  };

  const title = "Add a device";

  let body: ReactNode;
  if (stage.name === "review" && found) {
    body = (
      <SetupFrame
        title={title}
        onBack={() => setStage({ name: "scan" })}
        actions={
          <>
            <Button
              variant="filled"
              label="Add device"
              large
              full
              onPress={() => void add()}
            />
            <Button variant="text" label="Cancel" large full onPress={leave} />
          </>
        }
      >
        <Group>
          <SettingRow
            icon="phone"
            title={found.userId ?? "New device"}
            value={shortCode(found.fingerprint)}
            mono
            noChevron
          />
        </Group>
        <CodeBlock
          label="Fingerprint"
          text={groupFingerprint(found.fingerprint)}
          fingerprint
        />
      </SetupFrame>
    );
  } else if (stage.name === "unlock") {
    body = (
      <UnlockGate onBack={leave}>
        <RunOnce onRun={() => void add()} />
      </UnlockGate>
    );
  } else if (stage.name === "working") {
    body = (
      <SetupFrame title={title} onBack={() => undefined} centered>
        <ProgressPanel
          chip={found?.userId?.replace(/\s*<[^>]*>$/, "") || "New device"}
          chipIcon="phone"
          count={stage.done}
          total={stage.total}
        />
      </SetupFrame>
    );
  } else if (stage.name === "done") {
    body = (
      <SetupFrame
        title={title}
        onBack={leave}
        centered
        actions={
          <Button variant="filled" label="Done" large full onPress={leave} />
        }
      >
        {stage.failed === 0 ? (
          <Result state="ok" title="Device added" />
        ) : (
          <Result
            state="failed"
            title="Device added"
            chip={
              stage.failed === 1
                ? "1 entry not updated"
                : `${stage.failed} entries not updated`
            }
          />
        )}
      </SetupFrame>
    );
  } else if (stage.name === "failed") {
    body = (
      <SetupFrame
        title={title}
        onBack={leave}
        centered
        actions={
          <>
            <Button
              variant="filled"
              label="Try again"
              large
              full
              onPress={() => void add()}
            />
            <Button variant="text" label="Cancel" large full onPress={leave} />
          </>
        }
      >
        <Result
          state="failed"
          title="Could not add the device"
          text={stage.message}
        />
      </SetupFrame>
    );
  } else {
    body = <QrScanner visible onClose={leave} onCode={onCode} />;
  }

  return body;
}
