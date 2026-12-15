import { Pressable, StyleSheet, Text, View } from "react-native";
import { sans, type Theme, useStyles, useTheme } from "../theme";
import { Icon, type IconName } from "./icon";
import { RowBase } from "./row-base";

type SwitchProps = {
  value: boolean;
  onValueChange?: (value: boolean) => void;
  label: string;
};

/** Material 3 switch, 52 by 32. */
export function Switch({ value, onValueChange, label }: SwitchProps) {
  const styles = useStyles(makeStyles);
  return (
    <Pressable
      accessibilityRole="switch"
      accessibilityLabel={label}
      accessibilityState={{ checked: value }}
      hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
      onPress={() => onValueChange?.(!value)}
      style={[styles.track, value && styles.trackOn]}
    >
      <View style={[styles.thumb, value ? styles.thumbOn : styles.thumbOff]} />
    </Pressable>
  );
}

type SwitchRowProps = {
  title: string;
  icon?: IconName;
  value: boolean;
  onValueChange?: (value: boolean) => void;
};

export function SwitchRow({
  title,
  icon,
  value,
  onValueChange,
}: SwitchRowProps) {
  const { colors } = useTheme();
  const styles = useStyles(makeStyles);
  return (
    <RowBase
      minHeight={60}
      onPress={() => onValueChange?.(!value)}
      accessibilityRole="switch"
      accessibilityLabel={title}
      accessibilityState={{ checked: value }}
    >
      {icon ? <Icon name={icon} color={colors.primary} /> : null}
      <View style={styles.text}>
        <Text style={styles.title}>{title}</Text>
      </View>
      <Switch value={value} onValueChange={onValueChange} label={title} />
    </RowBase>
  );
}

const makeStyles = ({ colors }: Theme) =>
  StyleSheet.create({
    text: { flex: 1, minWidth: 0 },
    title: {
      ...sans(16, { weight: 500, leading: 1.25 }),
      color: colors.onSurface,
    },
    track: {
      width: 52,
      height: 32,
      borderRadius: 16,
      borderWidth: 2,
      borderColor: colors.outline,
      backgroundColor: colors.surfaceHigh,
    },
    trackOn: { backgroundColor: colors.primary, borderColor: colors.primary },
    thumb: { position: "absolute", borderRadius: 12 },
    thumbOff: {
      top: 6,
      left: 6,
      width: 16,
      height: 16,
      backgroundColor: colors.outline,
    },
    thumbOn: {
      top: 2,
      left: 22,
      width: 24,
      height: 24,
      backgroundColor: colors.onPrimary,
    },
  });
