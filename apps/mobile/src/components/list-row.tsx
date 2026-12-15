import { StyleSheet, Text, View } from "react-native";
import type { EntryIconSource } from "../lib/entry-icon";
import { sans, type Theme, useStyles, useTheme } from "../theme";
import { Radio } from "./choice-row";
import { RowBase } from "./row-base";
import { SiteTile, type SiteTileKind } from "./site-tile";

type ListRowProps = {
  title: string;
  sub?: string;
  kind?: SiteTileKind;
  letters?: string;
  /** Where to look for a real icon; see SiteTile. */
  icon?: EntryIconSource;
  /** A folder row: the tile gets a folder badge. */
  folder?: boolean;
  /** Part of the title to mark, matched without case. */
  highlight?: string;
  onPress?: () => void;
  onLongPress?: () => void;
  /** Show the selection circle at the end; `selected` fills it. */
  selecting?: boolean;
  selected?: boolean;
  /** Small label after the title, for example "Last used". */
  tag?: string;
  /** Text at the end of the row, for example "No code". */
  note?: string;
  /** Dims the row (not the note). */
  faded?: boolean;
};

/** Vault entry row. Put several in a Group. */
export function ListRow({
  title,
  sub,
  kind,
  letters,
  icon,
  folder,
  highlight,
  onPress,
  onLongPress,
  selecting,
  selected,
  tag,
  note,
  faded,
}: ListRowProps) {
  const { colors } = useTheme();
  const styles = useStyles(makeStyles);
  const at = highlight
    ? title.toLowerCase().indexOf(highlight.toLowerCase())
    : -1;
  return (
    <RowBase
      minHeight={60}
      onPress={onPress}
      onLongPress={onLongPress}
      background={selected ? colors.primaryContainer : undefined}
      accessibilityState={selecting ? { selected: !!selected } : undefined}
      style={styles.row}
    >
      <View style={[styles.main, faded && styles.faded]}>
        <SiteTile
          kind={kind}
          letters={letters}
          icon={icon}
          folder={folder}
          ringColor={selected ? colors.primaryContainer : undefined}
        />
        <View style={styles.text}>
          <View style={styles.titleLine}>
            <Text style={[styles.title, styles.titleText]} numberOfLines={1}>
              {at >= 0 && highlight ? (
                <>
                  {title.slice(0, at)}
                  <Text style={styles.mark}>
                    {title.slice(at, at + highlight.length)}
                  </Text>
                  {title.slice(at + highlight.length)}
                </>
              ) : (
                title
              )}
            </Text>
            {tag ? (
              <View style={styles.tag}>
                <Text style={styles.tagText}>{tag}</Text>
              </View>
            ) : null}
          </View>
          {sub ? (
            <Text style={styles.sub} numberOfLines={1}>
              {sub}
            </Text>
          ) : null}
        </View>
      </View>
      {note ? <Text style={styles.note}>{note}</Text> : null}
      {selecting ? <Radio selected={!!selected} /> : null}
    </RowBase>
  );
}

const makeStyles = ({ colors, radii }: Theme) =>
  StyleSheet.create({
    row: { paddingVertical: 6 },
    main: {
      flex: 1,
      minWidth: 0,
      flexDirection: "row",
      alignItems: "center",
      gap: 14,
    },
    faded: { opacity: 0.4 },
    text: { flex: 1, minWidth: 0 },
    titleLine: { flexDirection: "row", alignItems: "center", gap: 8 },
    titleText: { flexShrink: 1 },
    tag: {
      paddingHorizontal: 8,
      paddingVertical: 1,
      borderRadius: radii.sm,
      backgroundColor: colors.primaryContainer,
    },
    tagText: {
      ...sans(12, { weight: 600, leading: 1.4 }),
      color: colors.onPrimaryContainer,
    },
    note: {
      ...sans(13.5),
      marginLeft: 8,
      color: colors.onSurfaceVariant,
    },
    title: {
      ...sans(16, { weight: 500, leading: 1.25 }),
      color: colors.onSurface,
    },
    sub: {
      ...sans(13.5, { leading: 1.25 }),
      color: colors.onSurfaceVariant,
      marginTop: 1,
    },
    mark: {
      backgroundColor: colors.primaryContainer,
      color: colors.onPrimaryContainer,
    },
  });
