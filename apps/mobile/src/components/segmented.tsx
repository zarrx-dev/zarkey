import { Pressable, StyleSheet, Text, View } from "react-native";
import { sans, type Theme, useStyles, useTheme } from "../theme";
import { Icon } from "./icon";

type SegmentedProps = {
  options: string[];
  selected: number;
  onSelect: (index: number) => void;
  /** Space above the control; 16 by default. */
  marginTop?: number;
};

/** Single-choice segmented control with a check on the chosen segment. */
export function Segmented({
  options,
  selected,
  onSelect,
  marginTop,
}: SegmentedProps) {
  const { colors } = useTheme();
  const styles = useStyles(makeStyles);
  return (
    <View style={[styles.wrap, marginTop !== undefined && { marginTop }]}>
      {options.map((option, index) => {
        const on = index === selected;
        return (
          <Pressable
            key={option}
            accessibilityRole="radio"
            accessibilityState={{ checked: on }}
            onPress={() => onSelect(index)}
            android_ripple={{ color: colors.ripple }}
            style={[
              styles.seg,
              index > 0 && styles.divider,
              on && styles.segOn,
            ]}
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
        );
      })}
    </View>
  );
}

const makeStyles = ({ colors }: Theme) =>
  StyleSheet.create({
    wrap: {
      flexDirection: "row",
      marginTop: 16,
      borderWidth: 1,
      borderColor: colors.outline,
      borderRadius: 24,
      overflow: "hidden",
    },
    seg: {
      flex: 1,
      minHeight: 48,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 6,
    },
    divider: { borderLeftWidth: 1, borderLeftColor: colors.outline },
    segOn: { backgroundColor: colors.secondaryContainer },
    label: { ...sans(15, { weight: 600 }), color: colors.onSurface },
    labelOn: { color: colors.onSecondaryContainer },
  });
