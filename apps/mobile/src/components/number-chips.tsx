import { Pressable, StyleSheet, Text, View } from "react-native";
import { sans, type Theme, useStyles } from "../theme";

type NumberChipsProps = {
  values: number[];
  /** The number the owner tapped, shown filled. */
  selected?: number | null;
  /** The number that was wrong, shown in the error colour. */
  wrong?: number | null;
  /** Dims the chips and ignores taps. */
  disabled?: boolean;
  /** One row of equal, light buttons. */
  slim?: boolean;
  onPick?: (value: number) => void;
};

/** Three large number buttons for the number match of a sign-in request. */
export function NumberChips({
  values,
  selected,
  wrong,
  disabled,
  slim,
  onPick,
}: NumberChipsProps) {
  const styles = useStyles(makeStyles);
  return (
    <View style={[styles.row, slim && styles.rowSlim]}>
      {values.map((value) => {
        const on = value === selected;
        const bad = value === wrong;
        return (
          <Pressable
            key={value}
            accessibilityRole="button"
            accessibilityLabel={String(value)}
            disabled={disabled}
            onPress={() => onPick?.(value)}
            style={[
              styles.chip,
              slim && styles.chipSlim,
              on && styles.on,
              bad && styles.wrong,
              disabled && !bad && (slim ? styles.offSlim : styles.off),
            ]}
          >
            <Text
              style={[
                styles.text,
                slim && styles.textSlim,
                on && styles.onText,
                bad && styles.wrongText,
              ]}
            >
              {value}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const makeStyles = ({ colors, radii }: Theme) =>
  StyleSheet.create({
    row: { flexDirection: "row", gap: 12, marginTop: 14 },
    chip: {
      flex: 1,
      minHeight: 132,
      borderRadius: radii.xl,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: colors.surfaceContainer,
      borderWidth: 1,
      borderColor: colors.outlineVariant,
    },
    rowSlim: { gap: 10, marginTop: 0 },
    chipSlim: {
      minHeight: 68,
      borderRadius: 24,
      backgroundColor: "transparent",
      borderColor: colors.outline,
    },
    textSlim: { ...sans(30, { weight: 500 }) },
    offSlim: { opacity: 0.4 },
    on: { backgroundColor: colors.primary, borderColor: colors.primary },
    wrong: {
      backgroundColor: colors.errorContainer,
      borderColor: colors.error,
    },
    off: { opacity: 0.5 },
    text: {
      ...sans(40, { weight: 500 }),
      fontVariant: ["tabular-nums"],
      color: colors.onSurface,
    },
    onText: { color: colors.onPrimary },
    wrongText: { color: colors.onErrorContainer },
  });
