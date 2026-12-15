import { useLocalSearchParams, useRouter } from "expo-router";
import { useMemo, useState } from "react";
import { EmptyState } from "../../components/empty-state";
import { Fab, useFabCollapse } from "../../components/fab";
import { Screen } from "../../components/screen";
import { SearchBar } from "../../components/search-bar";
import { TopBar } from "../../components/top-bar";
import { useVault } from "../../lib/vault";
import { buildFolder } from "../../lib/vault-list";
import { MoveSnackbar } from "./move-notice";
import { NewEntrySheet } from "./new-entry-sheet";
import { PathSheet } from "./path-sheet";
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

/** A folder of the vault: its sub-folders, then its entries (design 02, Folders). */
export function FolderScreen() {
  const router = useRouter();
  const { path } = useLocalSearchParams<{ path: string }>();
  const { entries } = useVault();
  const [searching, setSearching] = useState(false);
  const [picker, setPicker] = useState(false);
  const fab = useFabCollapse();
  const refreshControl = useSyncRefresh();
  const openEntry = useOpenEntry();
  const openFolder = useOpenFolder();

  const base = useMemo(() => (path ?? "").split("/").filter(Boolean), [path]);
  const items = useMemo(() => buildFolder(entries, base), [entries, base]);
  const selection = useSelection(items);
  const move = useMove(items, selection, base.join("/"));

  return (
    <Screen bottom>
      {searching ? (
        <VaultSearch
          entries={entries}
          onClose={() => setSearching(false)}
          onOpen={openEntry}
        />
      ) : (
        <>
          {selection.selecting ? (
            <SelectionBar selection={selection} onMove={move.open} />
          ) : (
            <TopBar
              title={base[base.length - 1]}
              onBack={() => router.back()}
            />
          )}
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
            empty={<EmptyState title="Nothing here" kind="vault" />}
          />
          {selection.selecting ? null : (
            <Fab
              label="New entry"
              icon="plus"
              compact={fab.compact}
              onPress={() => setPicker(true)}
            />
          )}
          <NewEntrySheet
            visible={picker}
            onClose={() => setPicker(false)}
            folder={base.join("/")}
          />
          <PathSheet
            visible={move.sheet}
            onClose={move.close}
            value=""
            folders={move.folders}
            title={moveTitle(selection.picked.size)}
            actionLabel="Move"
            onDone={(target) => void move.run(target)}
          />
        </>
      )}
      <MoveSnackbar />
    </Screen>
  );
}
