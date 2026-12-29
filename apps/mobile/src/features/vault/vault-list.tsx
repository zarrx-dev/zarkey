import { useRouter } from "expo-router";
import {
  memo,
  type ReactElement,
  type ReactNode,
  useCallback,
  useMemo,
  useState,
} from "react";
import {
  FlatList,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  Platform,
  RefreshControl,
  type RefreshControlProps,
  StyleSheet,
  View,
} from "react-native";
import { Button } from "../../components/button";
import { EmptyState } from "../../components/empty-state";
import { GroupItem } from "../../components/group";
import { ListRow } from "../../components/list-row";
import { SearchBar } from "../../components/search-bar";
import { SectionLabel } from "../../components/section-label";
import { TopBar } from "../../components/top-bar";
import {
  knownAppLabel,
  useAppLabelsVersion,
  useAppTitle,
} from "../../lib/app-title";
import { describeEntry, type EntryDisplay } from "../../lib/entry-path";
import { useVault } from "../../lib/vault";
import {
  buildFlat,
  type EntryItem,
  entryCount,
  type FolderItem,
  type ListItem,
} from "../../lib/vault-list";
import { gap, radii, useTheme } from "../../theme";
import type { Selection } from "./use-selection";

const keyExtractor = (item: ListItem) => item.key;

export function ListTop() {
  return <View style={styles.top} />;
}

const listProps = {
  keyExtractor,
  initialNumToRender: 15,
  windowSize: 7,
  maxToRenderPerBatch: 10,
  removeClippedSubviews: Platform.OS === "android",
};

/** Takes a folder's path off the front of an app row's second line. */
function trimFolder(sub: string, base: string): string {
  return base ? sub.replace(`${base}/`, "") : sub;
}

/** What a row needs to take part in a selection. */
type RowSelect = {
  selecting: boolean;
  selected: boolean;
  /** Long-press, or a tap while selecting. */
  onSelect: (key: string) => void;
};

type EntryRowProps = RowSelect & {
  item: EntryItem;
  highlight?: string;
  onOpen: (path: string) => void;
};

const EntryRow = memo(function EntryRow({
  item,
  highlight,
  onOpen,
  selecting,
  selected,
  onSelect,
}: EntryRowProps) {
  const { entry } = item;
  const app = useAppTitle(entry.path);
  return (
    <GroupItem index={item.index} count={item.count}>
      <ListRow
        title={app?.title ?? item.title}
        sub={app ? trimFolder(app.sub, item.base) : item.sub}
        kind={entry.kind}
        letters={entry.letters}
        icon={{ path: entry.path }}
        highlight={highlight}
        selecting={selecting}
        selected={selected}
        onPress={() => (selecting ? onSelect(item.key) : onOpen(entry.path))}
        onLongPress={() => onSelect(item.key)}
      />
    </GroupItem>
  );
});

type FolderRowProps = RowSelect & {
  item: FolderItem;
  onOpen: (path: string) => void;
};

const FolderRow = memo(function FolderRow({
  item,
  onOpen,
  selecting,
  selected,
  onSelect,
}: FolderRowProps) {
  // The tile an entry with the folder's name would show.
  const shown = useMemo(() => describeEntry(item.name), [item.name]);
  return (
    <GroupItem index={item.index} count={item.count}>
      <ListRow
        title={item.name}
        sub={entryCount(item.entries)}
        kind={shown.kind}
        letters={shown.letters}
        icon={{ path: item.name }}
        folder
        selecting={selecting}
        selected={selected}
        onPress={() => (selecting ? onSelect(item.key) : onOpen(item.path))}
        onLongPress={() => onSelect(item.key)}
      />
    </GroupItem>
  );
});

const Header = memo(function Header({ text }: { text: string }) {
  return (
    <View style={styles.header}>
      <SectionLabel text={text} />
    </View>
  );
});

type VaultItemsProps = {
  items: ListItem[];
  highlight?: string;
  onOpen: (path: string) => void;
  onOpenFolder?: (path: string) => void;
  refreshControl?: ReactElement<RefreshControlProps>;
  keyboardPersist?: boolean;
  empty?: ReactElement;
  /** Makes rows selectable; leave out for a list that cannot be selected. */
  selection?: Selection;
  /** Scroll position updates, for a button that collapses while scrolling. */
  onScroll?: (event: NativeSyntheticEvent<NativeScrollEvent>) => void;
};

const noSelect = () => undefined;

/** The virtualized list of a vault screen: entry rows, folder rows and group headers, with the rounded top clip. */
export function VaultItems({
  items,
  highlight,
  onOpen,
  onOpenFolder,
  refreshControl,
  keyboardPersist,
  empty,
  selection,
  onScroll,
}: VaultItemsProps) {
  const picked = selection?.picked;
  const selecting = selection?.selecting ?? false;
  const onSelect = selection?.start ?? noSelect;
  const renderItem = useCallback(
    ({ item }: { item: ListItem }) => {
      if (item.type === "header") return <Header text={item.text} />;
      const select = {
        selecting,
        selected: picked?.has(item.key) ?? false,
        onSelect,
      };
      if (item.type === "folder") {
        return (
          <FolderRow
            item={item}
            onOpen={onOpenFolder ?? (() => undefined)}
            {...select}
          />
        );
      }
      return (
        <EntryRow
          item={item}
          highlight={highlight}
          onOpen={onOpen}
          {...select}
        />
      );
    },
    [highlight, onOpen, onOpenFolder, selecting, picked, onSelect],
  );
  return (
    <View style={styles.clip}>
      <FlatList
        {...listProps}
        data={items}
        extraData={picked}
        renderItem={renderItem}
        keyboardShouldPersistTaps={keyboardPersist ? "handled" : undefined}
        contentContainerStyle={styles.list}
        refreshControl={refreshControl}
        onScroll={onScroll}
        scrollEventThrottle={16}
        ListEmptyComponent={empty}
      />
    </View>
  );
}

/** Top bar while rows are picked: Close, the count, Select all and Move. */
export function SelectionBar({
  selection,
  onMove,
}: {
  selection: Selection;
  onMove: () => void;
}) {
  const count = selection.picked.size;
  return (
    <TopBar title={`${count} selected`} onClose={selection.clear}>
      <Button
        variant="text"
        label={selection.allPicked ? "Select none" : "Select all"}
        onPress={selection.toggleAll}
      />
      <Button
        variant="filled"
        label="Move"
        disabled={count === 0}
        onPress={onMove}
      />
    </TopBar>
  );
}

/** Pull-to-refresh control that syncs the store. */
export function useSyncRefresh(): ReactElement<RefreshControlProps> {
  const { colors } = useTheme();
  const { syncNow } = useVault();
  const [refreshing, setRefreshing] = useState(false);
  return (
    <RefreshControl
      refreshing={refreshing}
      colors={[colors.primary]}
      progressBackgroundColor={colors.surfaceContainer}
      onRefresh={() => {
        setRefreshing(true);
        void syncNow().finally(() => setRefreshing(false));
      }}
    />
  );
}

type VaultSearchProps = {
  entries: EntryDisplay[];
  onClose: () => void;
  onOpen: (path: string) => void;
  /** Stays between the search bar and the results, outside the scrolling list. */
  heading?: ReactNode;
};

/** Search bar and a flat list of matches across the whole vault. */
export function VaultSearch({
  entries,
  onClose,
  onOpen,
  heading,
}: VaultSearchProps) {
  const [query, setQuery] = useState("");
  const labelsVersion = useAppLabelsVersion();
  // biome-ignore lint/correctness/useExhaustiveDependencies: `labelsVersion` flips when an app name is learned
  const results = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return entries;
    return entries.filter(
      (entry) =>
        entry.path.toLowerCase().includes(needle) ||
        knownAppLabel(entry.path)?.toLowerCase().includes(needle),
    );
  }, [entries, query, labelsVersion]);
  const items = useMemo(() => buildFlat(results), [results]);
  const needle = query.trim();
  return (
    <>
      <SearchBar value={query} onChangeText={setQuery} onBack={onClose} />
      {heading}
      {needle ? (
        <View style={styles.label}>
          <SectionLabel
            text={
              results.length === 1 ? "1 result" : `${results.length} results`
            }
          />
        </View>
      ) : null}
      <ListTop />
      <VaultItems
        items={items}
        highlight={needle || undefined}
        onOpen={onOpen}
        keyboardPersist
        empty={
          needle ? <EmptyState title="No results" kind="vault" /> : undefined
        }
      />
    </>
  );
}

const styles = StyleSheet.create({
  top: { height: gap.g3 },
  label: { paddingHorizontal: 16 },
  header: { paddingBottom: gap.g3 },
  clip: {
    flex: 1,
    marginHorizontal: 16,
    borderTopLeftRadius: radii.xl,
    borderTopRightRadius: radii.xl,
    overflow: "hidden",
  },
  // 56 button + 16 margin + 16 air, so the last row clears the button
  list: { paddingBottom: 88 },
});

/** Opens an entry's detail screen. */
export function useOpenEntry(): (path: string) => void {
  const router = useRouter();
  return useCallback(
    (path: string) => router.push({ pathname: "/entry", params: { path } }),
    [router],
  );
}

/** Opens a folder of the vault. */
export function useOpenFolder(): (path: string) => void {
  const router = useRouter();
  return useCallback(
    (path: string) =>
      router.push({ pathname: "/vault/folder", params: { path } }),
    [router],
  );
}
