import { listEntries, readGpgId } from "@zarkey/native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useState } from "react";
import { Button } from "../../components/button";
import { Group } from "../../components/group";
import { Result } from "../../components/result";
import { SettingRow } from "../../components/setting-row";
import { appPaths } from "../../lib/paths";
import { useVault } from "../../lib/vault";
import { SetupFrame } from "./setup-frame";

function counts(): { entries: number; recipients: number } {
  let entries = 0;
  let recipients = 0;
  try {
    entries = listEntries(appPaths.store).length;
  } catch {
    // An empty or unreadable store counts as none.
  }
  try {
    recipients = readGpgId(appPaths.store, "").length;
  } catch {
    // No .gpg-id yet.
  }
  return { entries, recipients };
}

/** End of setup: the store is ready and this phone is a recipient. */
export function DoneScreen() {
  const router = useRouter();
  const { reload } = useVault();
  const params = useLocalSearchParams<{ kind?: string }>();
  const [numbers] = useState(counts);
  const added = params.kind === "added";

  const finish = () => {
    reload();
    // Drop every setup screen first, so Back on the vault leaves the app.
    if (router.canDismiss()) router.dismissAll();
    router.replace("/");
  };

  return (
    <SetupFrame
      onBack={finish}
      centered
      actions={
        <Button variant="filled" label="Done" large full onPress={finish} />
      }
    >
      <Result
        state="ok"
        title={added ? "This phone is added" : "Your store is ready"}
      />
      <Group>
        <SettingRow
          icon="vault"
          title="Entries"
          value={String(numbers.entries)}
          noChevron
        />
        <SettingRow
          icon="key"
          title="Recipients"
          value={String(numbers.recipients)}
          noChevron
        />
      </Group>
    </SetupFrame>
  );
}
