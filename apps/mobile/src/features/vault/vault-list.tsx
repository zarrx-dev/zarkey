import { useFocusEffect, useRouter } from "expo-router";
import {
  memo,
  type ReactElement,
  type ReactNode,
  useCallback,
  useMemo,
  useState,
} from "react";
import {
  BackHandler,
  FlatList,
  Keyboard,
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
import { FAB_SPACE } from "../../components/fab";
import { GroupItem } from "../../components/group";
import { IconButton } from "../../components/icon-button";
import { ListRow } from "../../components/list-row";
import { Drop, Glow, Grow } from "../../components/motion";
import { SearchBar } from "../../components/search-bar";
import { SectionLabel } from "../../components/section-label";
import { TopBar } from "../../components/top-bar";
import { appRowText } from "../../lib/app-row";
import {
  knownAppLabel,
  useAppLabelsVersion,
  useAppTitle,
} from "../../lib/app-title";
import { type ArrivalKind, isArrival } from "../../lib/arrival-logic";
import { describeEntry, type EntryDisplay } from "../../lib/entry-path";
import { readRecent } from "../../lib/recent";
import { existingRecent } from "../../lib/recent-logic";
import { useVault } from "../../lib/vault";
import {
  buildFlat,
  type EntryItem,
  entryCount,
  type FolderItem,
  type ListItem,
} from "../../lib/vault-list";
import { searchItems, searchVault } from "../../lib/vault-search";
import { gap, radii, useTheme } from "../../theme";
import { type Arrival, useArrivalKind } from "./arrival";
import { useCentredEmpty } from "./use-centred-empty";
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

/** Wraps a row that is new to the list in its motion. */
function Arriving({
  kind,
  children,
}: {
  kind?: ArrivalKind;
  children: ReactElement;
}) {
  if (kind === "land") return <Drop>{children}</Drop>;
  if (kind === "grow") return <Grow>{children}</Grow>;
  return children;
}

const glowOf = (kind?: ArrivalKind) =>
  kind === "land" || kind === "glow" ? <Glow /> : undefined;

/** What a row needs to take part in a selection. */
type RowSelect = {
  selecting: boolean;
  selected: boolean;
  /** Long-press, or a tap while selecting. */
  onSelect: (key: string) => void;
};

type EntryRowProps = RowSelect & {
  item: EntryItem;
  highlight?: string | string[];
  onOpen: (path: string) => void;
  /** Shown for reference only: dimmed and not tappable. */
  dimmed?: boolean;
  /** Set when the row is new to the list. */
  arrival: Arrival | null;
};

const EntryRow = memo(function EntryRow({
  item,
  highlight,
  onOpen,
  selecting,
  selected,
  onSelect,
  dimmed,
  arrival,
}: EntryRowProps) {
  const { entry } = item;
  const app = useAppTitle(entry.path);
  const text = appRowText(item, item.base, entry, app);
  const motion = useArrivalKind(arrival, item.key);
  return (
    <GroupItem index={item.index} count={item.count}>
      <Arriving kind={motion}>
        <ListRow
          title={text.title}
          sub={text.sub}
          kind={entry.kind}
          letters={entry.letters}
          icon={{ path: entry.path }}
          highlight={highlight}
          selecting={selecting}
          selected={selected}
          faded={dimmed}
          underlay={glowOf(motion)}
          onPress={
            dimmed
              ? undefined
              : () => (selecting ? onSelect(item.key) : onOpen(entry.path))
          }
          onLongPress={dimmed ? undefined : () => onSelect(item.key)}
        />
      </Arriving>
    </GroupItem>
  );
});

type FolderRowProps = RowSelect & {
  item: FolderItem;
  highlight?: string | string[];
  onOpen: (path: string) => void;
  /** Set when the row is new to the list. */
  arrival: Arrival | null;
};

const FolderRow = memo(function FolderRow({
  item,
  highlight,
  onOpen,
  selecting,
  selected,
  onSelect,
  arrival,
}: FolderRowProps) {
  // The tile an entry with the folder's name would show.
  const shown = useMemo(() => describeEntry(item.name), [item.name]);
  const motion = useArrivalKind(arrival, item.key);
  return (
    <GroupItem index={item.index} count={item.count}>
      <Arriving kind={motion}>
        <ListRow
          title={item.name}
          sub={
            item.where
              ? `${item.where}, ${entryCount(item.entries)}`
              : entryCount(item.entries)
          }
          kind={shown.kind}
          letters={shown.letters}
          icon={{ path: item.name }}
          folder
          highlight={highlight}
          selecting={selecting}
          selected={selected}
          underlay={glowOf(motion)}
          onPress={() => (selecting ? onSelect(item.key) : onOpen(item.path))}
          onLongPress={() => onSelect(item.key)}
        />
      </Arriving>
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
  /** A part, or several words, to mark in the titles. */
  highlight?: string | string[];
  /** Entry rows are dimmed and cannot be tapped, as on the Move screen. */
  dimEntries?: boolean;
  onOpen: (path: string) => void;
  onOpenFolder?: (path: string) => void;
  refreshControl?: ReactElement<RefreshControlProps>;
  keyboardPersist?: boolean;
  empty?: ReactElement;
  /** Makes rows selectable; leave out for a list that cannot be selected. */
  selection?: Selection;
  /** Scroll position updates, for a button that collapses while scrolling. */
  onScroll?: (event: NativeSyntheticEvent<NativeScrollEvent>) => void;
  /** Rows that are new to this list. */
  arrival?: Arrival | null;
  /** A message shows above the floating button: let the last rows scroll past it. */
  raised?: boolean;
};

const noSelect = () => undefined;

/** The virtualized list of a vault screen: entry rows, folder rows and group headers, with the rounded top clip. */
export function VaultItems({
  items,
  highlight,
  dimEntries,
  onOpen,
  onOpenFolder,
  refreshControl,
  keyboardPersist,
  empty,
  selection,
  onScroll,
  arrival,
  raised,
}: VaultItemsProps) {
  const { listRef, onListLayout, onMessageLayout, padding } = useCentredEmpty(
    items.length === 0,
  );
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
      const arrived =
        arrival && isArrival(item, arrival.paths) ? arrival : null;
      if (item.type === "folder") {
        return (
          <FolderRow
            item={item}
            arrival={arrived}
            highlight={highlight}
            onOpen={onOpenFolder ?? noSelect}
            {...select}
          />
        );
      }
      return (
        <EntryRow
          item={item}
          highlight={highlight}
          dimmed={dimEntries}
          onOpen={onOpen}
          arrival={arrived}
          {...select}
        />
      );
    },
    [
      highlight,
      dimEntries,
      onOpen,
      onOpenFolder,
      selecting,
      picked,
      onSelect,
      arrival,
    ],
  );
  return (
    <View ref={listRef} onLayout={onListLayout} style={styles.clip}>
      <FlatList
        {...listProps}
        data={items}
        extraData={picked}
        renderItem={renderItem}
        keyboardShouldPersistTaps={keyboardPersist ? "handled" : undefined}
        contentContainerStyle={
          items.length === 0
            ? [styles.listEmpty, { paddingBottom: padding }]
            : raised
              ? styles.listRaised
              : styles.list
        }
        refreshControl={refreshControl}
        onScroll={onScroll}
        scrollEventThrottle={16}
        ListEmptyComponent={
          empty ? (
            <View style={styles.message} onLayout={onMessageLayout}>
              {empty}
            </View>
          ) : undefined
        }
      />
    </View>
  );
}

/** Top bar while rows are picked: Close, the count, the actions and Move. */
export function SelectionBar({
  selection,
  onMove,
  onRename,
  onRemove,
}: {
  selection: Selection;
  onMove: () => void;
  /** Set when the one picked row is a folder. */
  onRename?: () => void;
  /** Set when that folder is empty. */
  onRemove?: () => void;
}) {
  const count = selection.picked.size;
  return (
    <TopBar title={`${count} selected`} onClose={selection.clear} tight>
      {onRename ? (
        <IconButton icon="edit" label="Rename folder" onPress={onRename} />
      ) : null}
      {onRemove ? (
        <IconButton
          icon="close"
          label="Remove empty folder"
          onPress={onRemove}
        />
      ) : null}
      <IconButton
        icon="check-all"
        label={selection.allPicked ? "Select none" : "Select all"}
        onPress={selection.toggleAll}
      />
      <Button
        variant="filled"
        label="Move"
        small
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
  /** `query` is what was typed when the entry was picked. */
  onOpen: (path: string, query: string) => void;
  /** Stays between the search bar and the results, outside the scrolling list. */
  heading?: ReactNode;
  /** To reopen the search as it was left. */
  initialQuery?: string;
};

/**
 * Search bar and a flat list of matches across the whole vault, for picking an
 * entry in autofill and in browser requests.
 */
export function VaultSearch({
  entries,
  onClose,
  onOpen,
  heading,
  initialQuery = "",
}: VaultSearchProps) {
  const [query, setQuery] = useState(initialQuery);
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
        onOpen={(path) => onOpen(path, query)}
        keyboardPersist
        empty={
          needle ? <EmptyState title="No results" kind="vault" /> : undefined
        }
      />
    </>
  );
}

type BrowseSearchProps = {
  entries: EntryDisplay[];
  localFolders: string[];
  /** Folder the search was opened in, "" at the top. */
  base: string;
  onClose: () => void;
  onOpen: (path: string) => void;
  onOpenFolder: (path: string) => void;
};

/** The search of the vault screens: folders and entries, the open folder first. */
export function BrowseSearch({
  entries,
  localFolders,
  base,
  onClose,
  onOpen,
  onOpenFolder,
}: BrowseSearchProps) {
  const [query, setQuery] = useState("");
  const labelsVersion = useAppLabelsVersion();
  const words = useMemo(() => query.split(/\s+/).filter(Boolean), [query]);
  const searching = words.length > 0;
  // Counts returns to this screen, as an entry may have been opened meanwhile.
  const [visit, setVisit] = useState(0);
  useFocusEffect(useCallback(() => setVisit((n) => n + 1), []));
  // With nothing typed: the recently used entries, or everything when there are none.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the stored list is read again on `visit`
  const idle = useMemo<ListItem[]>(() => {
    const recent = existingRecent(readRecent(), entries);
    if (recent.length === 0) return buildFlat(entries);
    return [
      { type: "header", key: "header:recent", text: "Recently used" },
      ...buildFlat(recent),
    ];
  }, [entries, visit]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `labelsVersion` flips when an app name is learned
  const found = useMemo(
    () =>
      searchItems(
        searchVault({
          entries,
          localFolders,
          query,
          base,
          labelOf: knownAppLabel,
        }),
        base,
      ),
    [entries, localFolders, query, base, labelsVersion],
  );

  // Back closes the search, but only while this screen is in front.
  useFocusEffect(
    useCallback(() => {
      const subscription = BackHandler.addEventListener(
        "hardwareBackPress",
        () => {
          onClose();
          return true;
        },
      );
      return () => subscription.remove();
    }, [onClose]),
  );

  const openFolder = useCallback(
    (path: string) => {
      Keyboard.dismiss();
      onOpenFolder(path);
    },
    [onOpenFolder],
  );

  return (
    <>
      <SearchBar value={query} onChangeText={setQuery} onBack={onClose} grow />
      <ListTop />
      <VaultItems
        items={searching ? found : idle}
        highlight={searching ? words : undefined}
        onOpen={onOpen}
        onOpenFolder={openFolder}
        keyboardPersist
        empty={
          searching ? <EmptyState title="No results" kind="vault" /> : undefined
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
  // The button and 16 of air, so the last row clears it
  list: { paddingBottom: FAB_SPACE + 16 },
  // Room for a two-line message and its margin on top of that
  listRaised: { paddingBottom: FAB_SPACE + 16 + 76 },
  // Fills the list, with the empty message in the middle of what the padding leaves
  listEmpty: { flexGrow: 1, justifyContent: "center" },
  // A row, so the message keeps its own height and can be measured
  message: { flexDirection: "row" },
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
