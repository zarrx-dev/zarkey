import type { ReactNode } from "react";
import { StyleSheet, Text, View } from "react-native";
import { mono, sans, type Theme, useStyles, useTheme } from "../theme";
import { Button } from "./button";
import { Icon, type IconName } from "./icon";
import { RowBase } from "./row-base";

type SettingRowProps = {
  title: string;
  icon?: IconName;
  /** Replaces the icon, for example an installed app's own icon. */
  leading?: ReactNode;
  value?: string;
  /** A further line under the value. */
  detail?: string;
  /** Short text at the end of the row, before the chevron. */
  trail?: string;
  /** Show the value in the mono font. */
  mono?: boolean;
  /** Hide the trailing chevron. */
  noChevron?: boolean;
  badge?: string;
  badgeTone?: "default" | "green";
  /** Label of a tonal button at the end of the row. */
  action?: string;
  onAction?: () => void;
  danger?: boolean;
  onPress?: () => void;
};

export function SettingRow({
  title,
  icon,
  leading,
  value,
  detail,
  trail,
  mono: monoValue,
  noChevron,
  badge,
  badgeTone = "default",
  action,
  onAction,
  danger,
  onPress,
}: SettingRowProps) {
  const { colors } = useTheme();
  const styles = useStyles(makeStyles);
  const chevron = !noChevron && !badge && !action;
  const titleColor = danger ? colors.onErrorContainer : colors.onSurface;
  return (
    <RowBase
      minHeight={68}
      onPress={onPress}
      background={danger ? colors.errorContainer : undefined}
    >
      {leading ??
        (icon ? (
          <Icon
            name={icon}
            color={danger ? colors.errorText : colors.primary}
          />
        ) : null)}
      <View style={styles.text}>
        <Text style={[styles.title, { color: titleColor }]}>{title}</Text>
        {value ? (
          <Text style={[styles.value, monoValue && styles.valueMono]}>
            {value}
          </Text>
        ) : null}
        {detail ? <Text style={styles.value}>{detail}</Text> : null}
      </View>
      {trail ? <Text style={styles.trail}>{trail}</Text> : null}
      {action ? (
        <Button label={action} variant="tonal" small onPress={onAction} />
      ) : null}
      {badge ? (
        <View
          style={[styles.badge, badgeTone === "green" && styles.badgeGreen]}
        >
          <Text
            style={[
              styles.badgeText,
              badgeTone === "green" && styles.badgeGreenText,
            ]}
          >
            {badge}
          </Text>
        </View>
      ) : null}
      {chevron ? <Icon name="chevron" color={colors.onSurfaceVariant} /> : null}
    </RowBase>
  );
}

const makeStyles = ({ colors, radii }: Theme) =>
  StyleSheet.create({
    text: { flex: 1, minWidth: 0 },
    title: sans(16, { weight: 500, leading: 1.25 }),
    value: {
      ...sans(14, { leading: 1.3 }),
      color: colors.onSurfaceVariant,
      marginTop: 1,
    },
    valueMono: mono(13.5),
    trail: {
      ...sans(14, { leading: 1.3 }),
      color: colors.onSurfaceVariant,
    },
    badge: {
      minHeight: 28,
      paddingHorizontal: 10,
      borderRadius: radii.sm,
      justifyContent: "center",
      backgroundColor: colors.secondaryContainer,
    },
    badgeGreen: { backgroundColor: colors.primaryContainer },
    badgeText: {
      ...sans(12.5, { weight: 600 }),
      color: colors.onSecondaryContainer,
    },
    badgeGreenText: { color: colors.onPrimaryContainer },
  });
