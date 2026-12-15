import type { ReactNode } from "react";
import { Pressable, StyleSheet, View, type ViewStyle } from "react-native";
import { useTheme } from "../theme";
import { groupRadius, useGroupPosition } from "./group";

type RowBaseProps = {
  children: ReactNode;
  minHeight: number;
  onPress?: () => void;
  onLongPress?: () => void;
  background?: string;
  style?: ViewStyle;
  accessibilityLabel?: string;
  accessibilityRole?: "button" | "switch" | "radio";
  accessibilityState?: { checked?: boolean; selected?: boolean };
};

/** Shared body of the rows that sit in a Group: rounded ends, ripple, padding. */
export function RowBase({
  children,
  minHeight,
  onPress,
  onLongPress,
  background,
  style,
  accessibilityLabel,
  accessibilityRole = "button",
  accessibilityState,
}: RowBaseProps) {
  const { colors } = useTheme();
  const position = useGroupPosition();
  const shape = [
    styles.row,
    groupRadius(position),
    { minHeight, backgroundColor: background ?? colors.surfaceContainer },
    style,
  ];

  if (!onPress) {
    return <View style={shape}>{children}</View>;
  }
  // Android ignores per-corner radii on the ripple mask, so the wrapper
  // clips it with the same corners.
  return (
    <View style={[groupRadius(position), styles.clip]}>
      <Pressable
        accessibilityRole={accessibilityRole}
        accessibilityLabel={accessibilityLabel}
        accessibilityState={accessibilityState}
        onPress={onPress}
        onLongPress={onLongPress}
        android_ripple={{ color: colors.ripple }}
        style={shape}
      >
        {children}
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  clip: { overflow: "hidden" },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 14,
    paddingVertical: 8,
    paddingHorizontal: 16,
    overflow: "hidden",
  },
});
