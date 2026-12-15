import type { ReactNode } from "react";
import { StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { sans, type Theme, useStyles } from "../theme";

type LargeTitleProps = {
  text: string;
  /** Right-aligned slot, vertically centred with the title. */
  children?: ReactNode;
};

/** Big page title, as on the vault home screen. */
export function LargeTitle({ text, children }: LargeTitleProps) {
  const { width } = useWindowDimensions();
  const styles = useStyles(makeStyles);
  const size = Math.min(52, Math.max(34, width * 0.115));
  return (
    <View style={styles.wrap}>
      <Text
        accessibilityRole="header"
        numberOfLines={1}
        style={[styles.text, { fontSize: size, lineHeight: size }]}
      >
        {text}
      </Text>
      {children ? <View style={styles.end}>{children}</View> : null}
    </View>
  );
}

const makeStyles = ({ colors }: Theme) =>
  StyleSheet.create({
    wrap: {
      minHeight: 62,
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      paddingLeft: 24,
      paddingRight: 16,
    },
    text: {
      ...sans(34, { weight: 600, axis: "headline", tracking: -0.015 }),
      color: colors.onSurface,
      flexShrink: 1,
    },
    end: {
      marginLeft: "auto",
      flexDirection: "row",
      alignItems: "center",
    },
  });
