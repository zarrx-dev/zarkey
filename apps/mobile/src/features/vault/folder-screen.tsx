import {
  useFocusEffect,
  useLocalSearchParams,
  useNavigation,
  useRouter,
} from "expo-router";
import { useCallback, useMemo, useState } from "react";
import { Breadcrumb } from "../../components/breadcrumb";
import { EmptyState } from "../../components/empty-state";
import { Fab, useFabCollapse } from "../../components/fab";
import { IconButton } from "../../components/icon-button";
import { Screen } from "../../components/screen";
import { TopBar } from "../../components/top-bar";
import { nearestFolder } from "../../lib/folder-route";
import { useVault } from "../../lib/vault";
import { buildFolder, directories } from "../../lib/vault-list";
import { useArrival } from "./arrival";
import { MoveSnackbar, useMoveNoticeShowing } from "./move-notice";
import { NewEntrySheet } from "./new-entry-sheet";
import { useFolderActions } from "./use-folder-actions";
import { useGoToFolder } from "./use-go-to-folder";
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

/** A folder of the vault: its sub-folders, then its entries. */
export function FolderScreen() {
  const router = useRouter();
  const navigation = useNavigation();
  const { path } = useLocalSearchParams<{ path: string }>();
  const { entries, localFolders, loaded } = useVault();
  const [searching, setSearching] = useState(false);
  const [picker, setPicker] = useState(false);
  const fab = useFabCollapse();
  const noticeShowing = useMoveNoticeShowing();
  const refreshControl = useSyncRefresh();
  const openEntry = useOpenEntry();
  const openFolder = useOpenFolder();
  const goToFolder = useGoToFolder();

  const base = useMemo(() => (path ?? "").split("/").filter(Boolean), [path]);
  const folder = base.join("/");
  const items = useMemo(
    () => buildFolder(entries, base, localFolders),
    [entries, base, localFolders],
  );
  const selection = useSelection(items);
  const fabShown = !searching && !selection.selecting;
  const move = useMove(items, selection, folder);
  const actions = useFolderActions(items, selection, folder);
  const closeSearch = useCallback(() => setSearching(false), []);
  const arrival = useArrival(folder);

  const known = useMemo(
    () => directories(entries, localFolders),
    [entries, localFolders],
  );
  const gone = loaded && folder !== "" && !known.has(folder);

  // The folder was renamed, removed or emptied away: show what is above it.
  useFocusEffect(
    useCallback(() => {
      if (!gone) return;
      // A navigation already under way, as after Undo, goes first.
      const timer = setTimeout(() => {
        if (navigation.isFocused()) goToFolder(nearestFolder(folder, known));
      }, 0);
      return () => clearTimeout(timer);
    }, [gone, folder, known, navigation, goToFolder]),
  );

  return (
    <Screen bottom>
      {searching ? (
        <BrowseSearch
          entries={entries}
          localFolders={localFolders}
          base={folder}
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
            <TopBar title={base[base.length - 1]} onBack={() => router.back()}>
              <IconButton
                icon="search"
                label="Search"
                onPress={() => {
                  selection.clear();
                  setSearching(true);
                }}
              />
            </TopBar>
          )}
          <Breadcrumb
            path={folder}
            onPress={selection.selecting ? undefined : goToFolder}
          />
          <ListTop />
          <VaultItems
            items={items}
            onOpen={openEntry}
            onOpenFolder={openFolder}
            refreshControl={refreshControl}
            selection={selection}
            onScroll={fab.onScroll}
            arrival={arrival}
            empty={<EmptyState title="Empty folder" kind="vault" />}
            raised={fabShown && noticeShowing}
          />
          {fabShown ? (
            <Fab
              label="New"
              icon="plus"
              compact={fab.compact}
              onPress={() => setPicker(true)}
            />
          ) : null}
        </>
      )}
      <NewEntrySheet
        visible={picker}
        onClose={() => setPicker(false)}
        folder={folder}
        onNewFolder={actions.newFolder}
      />
      {actions.dialogs}
      <MoveSnackbar folder={folder} aboveFab={fabShown} />
    </Screen>
  );
}
