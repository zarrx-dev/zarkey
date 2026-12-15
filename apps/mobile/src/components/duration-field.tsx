import { Pressable, StyleSheet, Text, View } from "react-native";
import {
  gap,
  sans,
  type Theme,
  textStyles,
  touch,
  useStyles,
  useTheme,
} from "../theme";

type DurationFieldProps = {
  label: string;
  options: string[];
  selected: string;
  onSelect: (option: string) => void;
};

/** A label over one row of equal time buttons; the chosen one is filled. */
export function DurationField({
  label,
  options,
  selected,
  onSelect,
}: DurationFieldProps) {
  const { colors } = useTheme();
  const styles = useStyles(makeStyles);
  return (
    <View>
      <Text style={styles.label}>{label}</Text>
      <View style={styles.row}>
        {options.map((option) => {
          const on = option === selected;
          return (
            <View key={option} style={styles.clip}>
              <Pressable
                accessibilityRole="radio"
                accessibilityState={{ checked: on }}
                onPress={() => onSelect(option)}
                android_ripple={{ color: colors.ripple }}
                style={[styles.btn, on && styles.btnOn]}
              >
                <Text
                  style={[styles.text, on && styles.textOn]}
                  numberOfLines={1}
                >
                  {option}
                </Text>
              </Pressable>
            </View>
          );
        })}
      </View>
    </View>
  );
}

const makeStyles = ({ colors, radii }: Theme) =>
  StyleSheet.create({
    label: {
      ...textStyles.caption,
      color: colors.onSurfaceVariant,
      marginHorizontal: gap.g1,
      marginBottom: gap.g2,
    },
    // Six buttons (the dev variant) still fit a 360 dp phone with the small gap.
    row: { flexDirection: "row", gap: gap.g1 },
    clip: { flex: 1, borderRadius: radii.md, overflow: "hidden" },
    btn: {
      minHeight: touch,
      paddingHorizontal: 2,
      borderRadius: radii.md,
      borderWidth: 1,
      borderColor: colors.outline,
      alignItems: "center",
      justifyContent: "center",
    },
    btnOn: {
      backgroundColor: colors.secondaryContainer,
      borderColor: colors.transparent,
    },
    text: { ...sans(13.5, { weight: 500 }), color: colors.onSurface },
    textOn: {
      ...sans(13.5, { weight: 600 }),
      color: colors.onSecondaryContainer,
    },
  });
