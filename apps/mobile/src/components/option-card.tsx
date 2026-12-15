import { Pressable, StyleSheet, Text, View } from "react-native";
import { sans, type Theme, useStyles, useTheme } from "../theme";
import { Button } from "./button";
import { Icon, type IconName } from "./icon";

type OptionCardProps = {
  title: string;
  icon?: IconName;
  sub?: string;
  /** Label of a tonal button instead of the chevron. */
  action?: string;
  onAction?: () => void;
  /** Greyed out option. */
  off?: boolean;
  onPress?: () => void;
  /** Place of the card in a run of cards. */
  position?: "first" | "middle" | "last" | "only";
};

/** Setup option with a big icon tile. Stack several with position set. */
export function OptionCard({
  title,
  icon = "key",
  sub,
  action,
  onAction,
  off,
  onPress,
  position = "only",
}: OptionCardProps) {
  const { colors, radii } = useTheme();
  const styles = useStyles(makeStyles);
  const top = position === "first" || position === "only";
  const bottom = position === "last" || position === "only";
  const corners = {
    borderTopLeftRadius: top ? radii.xl : 6,
    borderTopRightRadius: top ? radii.xl : 6,
    borderBottomLeftRadius: bottom ? radii.xl : 6,
    borderBottomRightRadius: bottom ? radii.xl : 6,
  };
  return (
    <View style={[styles.clip, corners, { marginTop: top ? 12 : 2 }]}>
      <Pressable
        accessibilityRole="button"
        onPress={onPress}
        android_ripple={{ color: colors.ripple }}
        style={[styles.card, corners]}
      >
        <View style={[styles.icon, off && styles.iconOff]}>
          <Icon
            name={icon}
            color={off ? colors.disabledFg : colors.onPrimaryContainer}
          />
        </View>
        <View style={styles.text}>
          <Text style={[styles.title, off && styles.titleOff]}>{title}</Text>
          {sub ? <Text style={styles.sub}>{sub}</Text> : null}
        </View>
        {action ? (
          <Button label={action} variant="tonal" small onPress={onAction} />
        ) : (
          <Icon name="chevron" color={colors.onSurfaceVariant} />
        )}
      </Pressable>
    </View>
  );
}

const makeStyles = ({ colors }: Theme) =>
  StyleSheet.create({
    clip: { overflow: "hidden" },
    card: {
      flexDirection: "row",
      alignItems: "center",
      gap: 16,
      minHeight: 72,
      paddingVertical: 12,
      paddingHorizontal: 16,
      backgroundColor: colors.surfaceContainer,
      overflow: "hidden",
    },
    icon: {
      width: 48,
      height: 48,
      borderRadius: 16,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: colors.primaryContainer,
    },
    iconOff: { backgroundColor: colors.disabledBg },
    text: { flex: 1, minWidth: 0 },
    title: {
      ...sans(17, { weight: 600, axis: "title", leading: 1.2 }),
      color: colors.onSurface,
    },
    titleOff: { color: colors.onSurfaceVariant },
    sub: {
      ...sans(14),
      marginTop: 2,
      color: colors.onSurfaceVariant,
    },
  });
