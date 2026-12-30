import { Pressable, StyleSheet, Text, View } from "react-native";
import { sans, type Theme, useStyles, useTheme } from "../theme";
import { Icon } from "./icon";

type CheckRowProps = {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  /** No background, one centred line: for a small choice under a field. */
  plain?: boolean;
};

/** A checkbox with its sentence, in a tonal row. */
export function CheckRow({ label, checked, onChange, plain }: CheckRowProps) {
  const { colors } = useTheme();
  const styles = useStyles(makeStyles);
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityState={{ checked }}
      accessibilityLabel={label}
      android_ripple={{ color: colors.ripple }}
      onPress={() => onChange(!checked)}
      style={[styles.row, plain && styles.plain]}
    >
      <View
        style={[styles.box, plain && styles.boxPlain, checked && styles.boxOn]}
      >
        {checked ? (
          <Icon
            name="check"
            size={16}
            strokeWidth={2.6}
            color={colors.onPrimary}
          />
        ) : null}
      </View>
      <Text style={styles.text}>{label}</Text>
    </Pressable>
  );
}

const makeStyles = ({ colors, radii, touch }: Theme) =>
  StyleSheet.create({
    row: {
      flexDirection: "row",
      alignItems: "flex-start",
      gap: 14,
      paddingVertical: 14,
      paddingHorizontal: 16,
      borderRadius: radii.lg,
      backgroundColor: colors.surfaceContainer,
      overflow: "hidden",
    },
    plain: {
      alignItems: "center",
      minHeight: touch,
      paddingVertical: 0,
      paddingHorizontal: 4,
      backgroundColor: colors.transparent,
    },
    boxPlain: { marginTop: 0 },
    box: {
      width: 22,
      height: 22,
      marginTop: 1,
      borderRadius: 6,
      borderWidth: 2,
      borderColor: colors.outline,
      alignItems: "center",
      justifyContent: "center",
    },
    boxOn: { backgroundColor: colors.primary, borderColor: colors.primary },
    text: {
      flex: 1,
      ...sans(15, { leading: 1.4 }),
      color: colors.onSurface,
    },
  });
