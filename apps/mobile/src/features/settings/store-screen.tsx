import { listEntries, type SyncStatus, syncStatus } from "@zarkey/native";
import { useFocusEffect, useRouter } from "expo-router";
import { useCallback, useState } from "react";
import { StyleSheet, View } from "react-native";
import { Button } from "../../components/button";
import { Dialog } from "../../components/dialog";
import { Group } from "../../components/group";
import { SettingRow } from "../../components/setting-row";
import { Snackbar } from "../../components/snackbar";
import {
  fetchRemoteStatus,
  loadRemote,
  pullRemote,
  pushRemote,
  SyncError,
} from "../../lib/git-sync";
import { appPaths } from "../../lib/paths";
import { useSettings } from "../../lib/settings";
import { timeAgo } from "../../lib/time-ago";
import { useVault } from "../../lib/vault";
import { removeStoreAndRemote } from "../setup/remove-store";
import { labelOf, syncModeOptions } from "./format";
import { keysSummary, loadKeysInfo } from "./keys-data";
import { OptionSheet } from "./option-sheet";
import { Body, PageFrame } from "./page-frame";
import { readRemote } from "./store-data";

function lastSyncText(status: SyncStatus | null): string {
  if (!status || status.lastSync === undefined) return "Never";
  const changes =
    status.behind > 0
      ? `${status.behind} to pull`
      : status.ahead > 0
        ? `${status.ahead} to push`
        : "no changes";
  return `${timeAgo(Number(status.lastSync))}, ${changes}`;
}

function entryCount(): number {
  try {
    return listEntries(appPaths.store).length;
  } catch {
    return 0;
  }
}

export function StoreScreen() {
  const router = useRouter();
  const { syncMode, setSyncMode, hasRemote, refreshRemote } = useSettings();
  const { reload } = useVault();
  const [status, setStatus] = useState<SyncStatus | null>(null);
  const [entries, setEntries] = useState(0);
  const [recipients, setRecipients] = useState("This phone");
  const [syncing, setSyncing] = useState(false);
  const [message, setMessage] = useState<{
    text: string;
    failed: boolean;
  } | null>(null);
  const [syncOpen, setSyncOpen] = useState(false);
  const [removeOpen, setRemoveOpen] = useState(false);
  const remote = hasRemote ? readRemote() : null;

  useFocusEffect(
    useCallback(() => {
      refreshRemote();
      setEntries(entryCount());
      setRecipients(keysSummary(loadKeysInfo()));
      try {
        setStatus(hasRemote ? syncStatus(appPaths.store) : null);
      } catch {
        setStatus(null);
      }
    }, [hasRemote, refreshRemote]),
  );

  const syncNow = async () => {
    if (syncing) return;
    setSyncing(true);
    try {
      const saved = await loadRemote();
      if (!saved) throw new SyncError("This store has no remote");
      await pullRemote(saved);
      await pushRemote(saved, "Sync from phone");
      setStatus(await fetchRemoteStatus(saved));
      setMessage({ text: "Synced", failed: false });
    } catch {
      setMessage({ text: "Sync failed", failed: true });
    } finally {
      setSyncing(false);
    }
  };

  const removeStore = () => {
    setRemoveOpen(false);
    try {
      removeStoreAndRemote();
    } catch {
      setMessage({ text: "Could not remove the store", failed: true });
      return;
    }
    refreshRemote();
    reload();
    router.replace("/setup");
  };

  const removeRow = (
    <Group>
      <SettingRow
        icon="trash"
        title="Remove store from this phone"
        danger
        noChevron
        onPress={() => setRemoveOpen(true)}
      />
    </Group>
  );

  return (
    <PageFrame
      title="Store"
      actions={
        hasRemote ? (
          <Button
            variant="filled"
            icon="sync"
            label={syncing ? "Syncing" : "Sync now"}
            large
            full
            disabled={syncing}
            onPress={() => void syncNow()}
          />
        ) : (
          <Button
            variant="filled"
            icon="plus"
            label="Add a remote"
            large
            full
            onPress={() => router.push("/setup/remote?mode=add")}
          />
        )
      }
      overlay={
        <>
          <Snackbar
            visible={message !== null}
            text={message?.text ?? ""}
            icon={message?.failed ? "alert" : "check"}
            onDismiss={() => setMessage(null)}
          />
          <OptionSheet
            visible={syncOpen}
            title="Auto-sync"
            options={syncModeOptions}
            value={syncMode}
            onSelect={setSyncMode}
            onClose={() => setSyncOpen(false)}
          />
          <Dialog
            visible={removeOpen}
            onClose={() => setRemoveOpen(false)}
            icon="trash"
            title="Remove the store from this phone?"
            actions={
              <>
                <Button
                  variant="text"
                  label="Cancel"
                  onPress={() => setRemoveOpen(false)}
                />
                <Button
                  variant="danger"
                  label="Remove store"
                  onPress={removeStore}
                />
              </>
            }
          />
        </>
      }
    >
      <Body>
        {hasRemote ? (
          <>
            <Group>
              <SettingRow
                icon="link"
                title="Remote URL"
                value={remote?.url ?? ""}
                mono
                noChevron
              />
              <SettingRow
                icon="key"
                title="Authentication"
                value={remote?.auth ?? "SSH key"}
                noChevron
              />
              <SettingRow
                icon="history"
                title="Branch"
                value={remote?.branch ?? ""}
                noChevron
              />
              <SettingRow
                icon="sync"
                title="Auto-sync"
                value={labelOf(syncModeOptions, syncMode)}
                onPress={() => setSyncOpen(true)}
              />
            </Group>
            <Group>
              <SettingRow
                icon="check"
                title="Last sync"
                value={lastSyncText(status)}
                noChevron
              />
            </Group>
          </>
        ) : (
          <Group>
            <SettingRow
              icon="phone"
              title="Location"
              value="On this phone"
              noChevron
            />
            <SettingRow
              icon="vault"
              title="Entries"
              value={String(entries)}
              noChevron
            />
            <SettingRow
              icon="key"
              title="Recipients"
              value={recipients}
              noChevron
            />
            <SettingRow
              icon="note"
              title="Format"
              value="pass compatible"
              noChevron
            />
            <SettingRow icon="link" title="Remote" value="None" noChevron />
          </Group>
        )}
        <View style={styles.push} />
        {removeRow}
      </Body>
    </PageFrame>
  );
}

const styles = StyleSheet.create({
  push: { flex: 1, minHeight: 12 },
});
