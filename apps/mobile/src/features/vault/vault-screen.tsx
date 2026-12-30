import { VaultListStyle } from "@zarkey/native";
import { Redirect, useIsFocused, useRouter } from "expo-router";
import { useCallback, useEffect, useMemo, useState } from "react";
import { StyleSheet, View } from "react-native";
import { Banner } from "../../components/banner";
import { Button } from "../../components/button";
import { Chip } from "../../components/chip";
import { Dialog } from "../../components/dialog";
import { EmptyState } from "../../components/empty-state";
import { FAB_SPACE, Fab, useFabCollapse } from "../../components/fab";
import { IconButton } from "../../components/icon-button";
import { ProgressBar } from "../../components/progress-bar";
import { Screen } from "../../components/screen";
import { Snackbar } from "../../components/snackbar";
import { useSettings } from "../../lib/settings";
import { useVault } from "../../lib/vault";
import { buildFlat, buildFolder, buildGroups } from "../../lib/vault-list";
import { gap, useTheme } from "../../theme";
import { groupFingerprint } from "../settings/format";
import { useArrival } from "./arrival";
import { AutofillCard } from "./autofill-card";
import { MoveSnackbar, useMoveNoticeShowing } from "./move-notice";
import { NewEntrySheet } from "./new-entry-sheet";
import { SyncButton } from "./sync-button";
import { useAppUpdate } from "./use-app-update";
import { useFolderActions } from "./use-folder-actions";
import { useMove } from "./use-move";
import { useSelection } from "./use-selection";
import {
  BrowseSearch,
  ListTop,
  SelectionBar,
  useOpenEntry,
  useOpenFolder,
  useSyncRefresh,
  VaultItems,
} from "./vault-list";
import { VaultTitle } from "./vault-title";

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
  const noticeShowing = useMoveNoticeShowing();
  const refreshControl = useSyncRefresh();
  const openEntry = useOpenEntry();
  const openFolder = useOpenFolder();

  useEffect(() => {
    syncOnOpen();
  }, [syncOnOpen]);

  const style = settings.vaultListStyle;
  const items = useMemo(() => {
    if (style === VaultListStyle.Groups) return buildGroups(vault.entries);
    if (style === VaultListStyle.Folders) {
      return buildFolder(vault.entries, [], vault.localFolders);
    }
    return buildFlat(vault.entries);
  }, [vault.entries, vault.localFolders, style]);

  const selection = useSelection(items);
  const move = useMove(items, selection, "");
  // Flat and Groups list no folders, so a new one is opened to be seen.
  const actions = useFolderActions(
    items,
    selection,
    "",
    style === VaultListStyle.Folders ? undefined : openFolder,
  );
  const closeSearch = useCallback(() => setSearching(false), []);
  const arrival = useArrival("");
  const focused = useIsFocused();
  const topLevel = focused && !searching && !selection.selecting;
  const appUpdate = useAppUpdate(topLevel);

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

  // Empty folders are something to show in the Folders style only.
  const empty =
    vault.loaded &&
    vault.entries.length === 0 &&
    (style !== VaultListStyle.Folders || vault.localFolders.length === 0);
  const fabShown = !searching && !empty && !selection.selecting;
  // One bar at a time at the bottom: the move message goes first.
  const restartShown = appUpdate.downloaded && !searching && !noticeShowing;
  // The autofill card gives way to every other card.
  const autofillCardShown =
    !selection.selecting &&
    vault.entries.length > 0 &&
    phase !== "failed" &&
    !firstNewKey &&
    !appUpdate.security;
  // Never over another dialog or sheet.
  const updateOffered =
    appUpdate.offer && topLevel && !picker && !details && !actions.open;

  return (
    <Screen bottom>
      {searching ? (
        <BrowseSearch
          entries={vault.entries}
          localFolders={vault.localFolders}
          base=""
          onClose={closeSearch}
          onOpen={openEntry}
          onOpenFolder={openFolder}
        />
      ) : (
        <>
          {selection.selecting ? (
            <SelectionBar
              selection={selection}
              onMove={move}
              onRename={actions.rename}
              onRemove={actions.remove}
            />
          ) : (
            <VaultTitle>
              <IconButton
                icon="search"
                label="Search"
                color={colors.primary}
                onPress={() => {
                  selection.clear();
                  setSearching(true);
                }}
              />
              {status}
              <IconButton
                icon="gear"
                label="Settings"
                color={colors.primary}
                onPress={() => router.push("/settings")}
              />
            </VaultTitle>
          )}
          <View style={styles.cards}>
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
            {appUpdate.security ? (
              <Banner compact icon="shield" title="Security update">
                <Button
                  variant="filled"
                  label="Update"
                  onPress={appUpdate.updateCritical}
                />
              </Banner>
            ) : null}
            <AutofillCard visible={autofillCardShown} />
          </View>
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
              <ListTop />
              <VaultItems
                items={items}
                onOpen={openEntry}
                onOpenFolder={openFolder}
                refreshControl={refreshControl}
                selection={selection}
                onScroll={fab.onScroll}
                arrival={arrival}
                raised={fabShown && (noticeShowing || restartShown)}
              />
              {fabShown ? (
                <Fab
                  label="New"
                  icon="plus"
                  compact={fab.compact}
                  onPress={newEntry}
                />
              ) : null}
            </>
          )}
        </>
      )}
      <NewEntrySheet
        visible={picker}
        onClose={() => setPicker(false)}
        onNewFolder={actions.newFolder}
      />
      {actions.dialogs}
      <MoveSnackbar folder="" aboveFab={fabShown} />
      {/* No onDismiss: it stays until Restart. */}
      <Snackbar
        visible={restartShown}
        text="Update ready"
        offset={fabShown ? FAB_SPACE : 0}
        action={{ label: "Restart", onPress: appUpdate.restart }}
      />
      <Dialog
        visible={updateOffered}
        onClose={appUpdate.later}
        icon="sync"
        iconTone="primary"
        title="Update available"
        stacked
        actions={
          <>
            <Button
              variant="filled"
              label="Update now"
              full
              onPress={appUpdate.updateNow}
            />
            <Button
              variant="text"
              label="Remind me later"
              full
              onPress={appUpdate.later}
            />
            <Button
              variant="text"
              label="Skip this version"
              full
              onPress={appUpdate.skip}
            />
          </>
        }
      />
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

const styles = StyleSheet.create({
  cards: { paddingHorizontal: gap.g4 },
});
