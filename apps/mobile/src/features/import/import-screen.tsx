import { useRouter } from "expo-router";
import { useState } from "react";
import { Button } from "../../components/button";
import { OptionCard } from "../../components/option-card";
import { Result } from "../../components/result";
import { Body, PageFrame } from "../settings/page-frame";
import { useImport } from "./import-flow";

/** Import: choose where the entries come from (design 2026-12-19-02, Choose). */
export function ImportScreen() {
  const router = useRouter();
  const flow = useImport();
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const pickFile = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const result = await flow.choosePasswordFile();
      if (result.kind === "failed") setFailure(result.text);
      else if (result.kind === "ok") {
        setFailure(null);
        router.push("/import/preview");
      } else if (result.kind === "protected") {
        setFailure(null);
        router.push("/import/file-password");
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
            onPress={() => void pickFile()}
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
    <PageFrame title="Import">
      <Body>
        <OptionCard
          icon="note"
          title="Password file"
          sub="CSV or protected file"
          position="first"
          onPress={() => void pickFile()}
        />
        <OptionCard
          icon="clock"
          title="Authenticator app"
          sub="QR code or export file"
          position="last"
          onPress={() => router.push("/import/authenticator")}
        />
      </Body>
    </PageFrame>
  );
}
