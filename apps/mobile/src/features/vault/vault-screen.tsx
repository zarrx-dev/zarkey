import { VaultListStyle } from "@zarkey/native";
import { Redirect, useRouter } from "expo-router";
import { useEffect, useMemo, useState } from "react";
import { Banner } from "../../components/banner";
import { Button } from "../../components/button";
import { Chip } from "../../components/chip";
import { Dialog } from "../../components/dialog";
import { EmptyState } from "../../components/empty-state";
import { Fab, useFabCollapse } from "../../components/fab";
import { IconButton } from "../../components/icon-button";
import { LargeTitle } from "../../components/large-title";
import { ProgressBar } from "../../components/progress-bar";
import { Screen } from "../../components/screen";
import { SearchBar } from "../../components/search-bar";
import { useSettings } from "../../lib/settings";
import { useVault } from "../../lib/vault";
import { buildFlat, buildFolder, buildGroups } from "../../lib/vault-list";
import { useTheme } from "../../theme";
import { groupFingerprint } from "../settings/format";
import { MoveSnackbar } from "./move-notice";
import { NewEntrySheet } from "./new-entry-sheet";
import { PathSheet } from "./path-sheet";
import { SyncButton } from "./sync-button";
import { moveTitle, useMove } from "./use-move";
import { useSelection } from "./use-selection";
import {
  ListTop,
  SelectionBar,
  useOpenEntry,
  useOpenFolder,
  useSyncRefresh,
  VaultItems,
  VaultSearch,
} from "./vault-list";

/** Home screen: the vault (design 2026-12-07-09). */
export function VaultScreen() {
  const router = useRouter();
  const { colors } = useTheme();
  const vault = useVault();
  const { syncOnOpen } = vault;
  const { settings } = useSettings();
  const [searching, setSearching] = useState(false);
  const [details, setDetails] = useState(false);
  const [picker, setPicker] = useState(false);
  const fab = useFabCollapse();
  const refreshControl = useSyncRefresh();
  const openEntry = useOpenEntry();
  const openFolder = useOpenFolder();

  useEffect(() => {
    syncOnOpen();
  }, [syncOnOpen]);

  const style = settings.vaultListStyle;
  const items = useMemo(() => {
    if (style === VaultListStyle.Groups) return buildGroups(vault.entries);
    if (style === VaultListStyle.Folders) return buildFolder(vault.entries, []);
    return buildFlat(vault.entries);
  }, [vault.entries, style]);

  const selection = useSelection(items);
  const move = useMove(items, selection, "");

  if (vault.loaded && !vault.hasStore) return <Redirect href="/setup" />;

  const newEntry = () => setPicker(true);

  const { phase, error } = vault.sync;
  const firstNewKey = vault.newKeys[0];
  const status =
    phase === "failed" ? (
      <Chip icon="alert" label="Not synced" tone="error" />
    ) : (
      <SyncButton
        syncing={phase === "syncing"}
        onPress={() => void vault.syncNow()}
      />
    );

  const empty = vault.loaded && vault.entries.length === 0;

  return (
    <Screen bottom>
      {searching ? (
        <VaultSearch
          entries={vault.entries}
          onClose={() => setSearching(false)}
          onOpen={openEntry}
        />
      ) : (
        <>
          {selection.selecting ? (
            <SelectionBar selection={selection} onMove={move.open} />
          ) : (
            <LargeTitle text="Zarkey">
              {status}
              <IconButton
                icon="gear"
                label="Settings"
                color={colors.primary}
                onPress={() => router.push("/settings")}
              />
            </LargeTitle>
          )}
          {phase === "failed" ? (
            <Banner tone="error" icon="alert" title="Could not sync">
              <Button
                variant="text"
                label="Details"
                small
                onPress={() => setDetails(true)}
              />
              <Button
                variant="text"
                label="Try again"
                small
                onPress={() => void vault.syncNow()}
              />
            </Banner>
          ) : null}
          {firstNewKey ? (
            <Banner
              icon="key"
              title={
                vault.newKeys.length > 1
                  ? `${vault.newKeys.length} new keys in your store`
                  : "New key in your store"
              }
              text={`${firstNewKey.name}, ${groupFingerprint(firstNewKey.fingerprint).split(" ").slice(0, 4).join(" ")}`}
            >
              <Button
                variant="text"
                label="Review"
                small
                onPress={() =>
                  router.push({
                    pathname: "/settings/new-key",
                    params: { fingerprint: firstNewKey.fingerprint },
                  })
                }
              />
            </Banner>
          ) : null}
          {phase === "syncing" ? <ProgressBar value={55} /> : null}
          {empty ? (
            <EmptyState title="Your vault is empty" kind="vault">
              <Button
                variant="filled"
                icon="plus"
                label="New entry"
                large
                full
                onPress={newEntry}
              />
              <Button
                variant="outlined"
                icon="import"
                label="Import"
                large
                full
                onPress={() => router.push("/import")}
              />
            </EmptyState>
          ) : (
            <>
              <SearchBar
                onPress={() => {
                  selection.clear();
                  setSearching(true);
                }}
              />
              <ListTop />
              <VaultItems
                items={items}
                onOpen={openEntry}
                onOpenFolder={openFolder}
                refreshControl={refreshControl}
                selection={selection}
                onScroll={fab.onScroll}
              />
              {selection.selecting ? null : (
                <Fab
                  label="New entry"
                  icon="plus"
                  compact={fab.compact}
                  onPress={newEntry}
                />
              )}
            </>
          )}
        </>
      )}
      <NewEntrySheet visible={picker} onClose={() => setPicker(false)} />
      <PathSheet
        visible={move.sheet}
        onClose={move.close}
        value=""
        folders={move.folders}
        title={moveTitle(selection.picked.size)}
        actionLabel="Move"
        onDone={(path) => void move.run(path)}
      />
      <MoveSnackbar />
      <Dialog
        visible={details}
        onClose={() => setDetails(false)}
        title="Could not sync"
        text={error ?? undefined}
        actions={
          <Button
            variant="text"
            label="Close"
            onPress={() => setDetails(false)}
          />
        }
      />
    </Screen>
  );
}
