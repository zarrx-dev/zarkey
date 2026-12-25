import { StyleSheet, Text, View } from "react-native";
import {
  mono,
  sans,
  type Theme,
  textStyles,
  useStyles,
  useTheme,
} from "../theme";
import { Icon } from "./icon";
import { ProgressBar } from "./progress-bar";
import { SiteTile } from "./site-tile";

type RequestBlockProps = {
  site: string;
  /** A code request shows "Code for <site>", a sign-up "New login for <site>", a save "Save login for <site>". */
  kind?: "login" | "code" | "signup" | "save";
  device: string;
  /** Seconds left; leave out once the request is finished. */
  seconds?: number | null;
  total?: number;
  expired?: boolean;
};

function clock(seconds: number): string {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

/** Who asks (site, browser), how it arrived, the time left and the trust line. */
export function RequestBlock({
  site,
  kind = "login",
  device,
  seconds,
  total = 60,
  expired,
}: RequestBlockProps) {
  const { colors } = useTheme();
  const styles = useStyles(makeStyles);
  const showTime = expired || (seconds !== null && seconds !== undefined);
  const left = expired ? 0 : (seconds ?? 0);
  return (
    <View style={styles.block}>
      <View style={styles.id}>
        <SiteTile size="lg" kind="globe" />
        <Text style={styles.site}>
          {kind === "code"
            ? `Code for ${site}`
            : kind === "signup"
              ? `New login for ${site}`
              : kind === "save"
                ? `Save login for ${site}`
                : site}
        </Text>
      </View>
      <View style={styles.row}>
        <View style={styles.device}>
          <Icon name="laptop" color={colors.onSurfaceVariant} />
          <Text style={styles.deviceText}>{device}</Text>
        </View>
      </View>
      <View style={styles.route}>
        <View style={styles.routeIcon}>
          <Icon name="globe" size={20} color={colors.onTertiaryContainer} />
        </View>
        <Text style={styles.routeText}>Via relay</Text>
      </View>
      {showTime ? (
        <View style={styles.expiry}>
          <Icon name="clock" size={18} color={colors.onSurfaceVariant} />
          <Text style={styles.expiryLabel}>
            {expired ? "Time left" : "Expires in"}
          </Text>
          <View style={styles.track}>
            <ProgressBar value={(100 * left) / total} />
          </View>
          <Text style={[styles.time, expired && styles.timeExpired]}>
            {expired ? "Expired" : clock(left)}
          </Text>
        </View>
      ) : null}
    </View>
  );
}

const makeStyles = ({ colors, radii }: Theme) =>
  StyleSheet.create({
    block: { paddingHorizontal: 16, paddingTop: 4 },
    id: {
      flexDirection: "row",
      alignItems: "center",
      gap: 14,
      paddingHorizontal: 8,
    },
    site: {
      ...sans(32, { weight: 600, axis: "title", leading: 1.1 }),
      flexShrink: 1,
      color: colors.onSurface,
    },
    row: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      minHeight: 44,
      paddingHorizontal: 8,
      marginTop: 6,
    },
    device: { flexDirection: "row", alignItems: "center", gap: 10 },
    deviceText: {
      ...sans(16, { weight: 500 }),
      flexShrink: 1,
      color: colors.onSurface,
    },
    route: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      marginTop: 6,
      paddingVertical: 10,
      paddingLeft: 10,
      paddingRight: 14,
      borderRadius: radii.lg,
      backgroundColor: colors.surfaceContainer,
    },
    routeIcon: {
      width: 36,
      height: 36,
      borderRadius: 18,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: colors.tertiaryContainer,
    },
    routeText: { ...sans(15, { weight: 600 }), color: colors.onSurface },
    expiry: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      marginTop: 10,
      marginHorizontal: 8,
    },
    expiryLabel: { ...textStyles.rowSub, color: colors.onSurfaceVariant },
    track: { flex: 1 },
    time: { ...mono(13.5, { weight: 500 }), color: colors.onSurface },
    timeExpired: { color: colors.errorText },
  });
