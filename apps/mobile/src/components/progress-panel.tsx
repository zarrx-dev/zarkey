import { StyleSheet, Text, View } from "react-native";
import { mono, sans, type Theme, useStyles, useTheme } from "../theme";
import { Chip } from "./chip";
import { Icon, type IconName } from "./icon";
import { NfcArt } from "./nfc-art";
import { SiteTile } from "./site-tile";

type ProgressPanelProps = {
  count: number;
  total: number;
  /** Show the phone-and-key illustration instead of the key tile. */
  art?: "nfc" | "usb" | "touch";
  artHeight?: number;
  chip?: string;
  chipIcon?: IconName;
  /** Grey the meter and make the chip red. */
  paused?: boolean;
  /** Current item, shown in mono under the meter. */
  path?: string;
};

/** Progress of a long job such as an import or key move. */
export function ProgressPanel({
  count,
  total,
  art,
  artHeight = 150,
  chip,
  chipIcon = "check",
  paused,
  path,
}: ProgressPanelProps) {
  const { colors } = useTheme();
  const styles = useStyles(makeStyles);
  const percent = total > 0 ? Math.round((100 * count) / total) : 0;
  return (
    <View style={styles.panel}>
      {art ? (
        <NfcArt mode={art} height={artHeight} />
      ) : (
        <SiteTile kind="key" size="xl" />
      )}
      {chip ? (
        <View style={styles.chipRow}>
          <Chip
            label={chip}
            icon={chipIcon}
            tone={paused ? "error" : "default"}
          />
        </View>
      ) : null}
      <Text style={styles.count}>
        {count}
        <Text style={styles.of}>{`  of ${total}`}</Text>
      </Text>
      <View
        accessibilityRole="progressbar"
        accessibilityValue={{ min: 0, max: total, now: count }}
        style={styles.meter}
      >
        <View
          style={[
            styles.fill,
            { width: `${percent}%` },
            paused && { backgroundColor: colors.outline },
          ]}
        />
      </View>
      {path ? (
        <View style={styles.path}>
          <Icon name="key" size={18} color={colors.onSurfaceVariant} />
          <Text
            style={styles.pathText}
            numberOfLines={1}
            ellipsizeMode="middle"
          >
            {path}
          </Text>
        </View>
      ) : null}
    </View>
  );
}

const makeStyles = ({ colors }: Theme) =>
  StyleSheet.create({
    panel: { alignItems: "center", gap: 14 },
    // The chip sets alignSelf: "flex-start"; a row puts that on the vertical
    // axis, so justifyContent centres it horizontally.
    chipRow: { flexDirection: "row", justifyContent: "center" },
    count: {
      ...sans(64, { weight: 500, axis: "display" }),
      lineHeight: 64,
      color: colors.onSurface,
      fontVariant: ["tabular-nums"],
    },
    of: {
      ...sans(22),
      color: colors.onSurfaceVariant,
    },
    meter: {
      width: "100%",
      height: 12,
      borderRadius: 6,
      backgroundColor: colors.outlineVariant,
      overflow: "hidden",
    },
    fill: { height: "100%", borderRadius: 6, backgroundColor: colors.primary },
    path: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      maxWidth: "100%",
    },
    pathText: { ...mono(13.5), flexShrink: 1, color: colors.onSurfaceVariant },
  });
