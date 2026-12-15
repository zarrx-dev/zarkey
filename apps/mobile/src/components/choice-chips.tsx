import { Pressable, StyleSheet, Text, View } from "react-native";
import { sans, type Theme, useStyles, useTheme } from "../theme";
import { Icon } from "./icon";

type ChoiceChipsProps = {
  options: string[];
  selected: string;
  onSelect: (option: string) => void;
};

/** Wrapping filter chips with a check on the chosen one. */
export function ChoiceChips({ options, selected, onSelect }: ChoiceChipsProps) {
  const { colors } = useTheme();
  const styles = useStyles(makeStyles);
  return (
    <View style={styles.wrap}>
      {options.map((option) => {
        const on = option === selected;
        return (
          <View key={option} style={styles.clip}>
            <Pressable
              accessibilityRole="radio"
              accessibilityState={{ checked: on }}
              onPress={() => onSelect(option)}
              android_ripple={{ color: colors.ripple }}
              style={[styles.chip, on && styles.chipOn]}
            >
              {on ? (
                <Icon
                  name="check"
                  size={18}
                  color={colors.onSecondaryContainer}
                />
              ) : null}
              <Text style={[styles.label, on && styles.labelOn]}>{option}</Text>
            </Pressable>
          </View>
        );
      })}
    </View>
  );
}

const makeStyles = ({ colors }: Theme) =>
  StyleSheet.create({
    wrap: { flexDirection: "row", flexWrap: "wrap", columnGap: 8, rowGap: 6 },
    clip: { borderRadius: 12, overflow: "hidden" },
    chip: {
      minHeight: 44,
      paddingHorizontal: 16,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: colors.outline,
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      overflow: "hidden",
    },
    chipOn: {
      backgroundColor: colors.secondaryContainer,
      borderColor: colors.transparent,
    },
    label: { ...sans(14.5, { weight: 500 }), color: colors.onSurface },
    labelOn: {
      ...sans(14.5, { weight: 600 }),
      color: colors.onSecondaryContainer,
    },
  });
