import type { ReactNode } from "react";
import { ScrollView, StyleSheet, Text, View } from "react-native";
import { mono, type Theme, useStyles } from "../theme";

type SampleCardProps = {
  text: string;
  /** Action buttons under the sample. */
  children?: ReactNode;
};

/**
 * Generated sample, such as a password. It wraps over as many lines as it needs and scrolls
 * once it is taller than `maxHeight`, so the controls below stay on screen.
 */
export function SampleCard({ text, children }: SampleCardProps) {
  const styles = useStyles(makeStyles);
  return (
    <View style={styles.card}>
      <ScrollView
        style={styles.scroll}
        nestedScrollEnabled
        showsVerticalScrollIndicator={false}
      >
        <Text
          style={text.length > 40 ? styles.longText : styles.text}
          selectable
        >
          {text}
        </Text>
      </ScrollView>
      {children ? <View style={styles.actions}>{children}</View> : null}
    </View>
  );
}

const makeStyles = ({ colors, radii }: Theme) =>
  StyleSheet.create({
    card: {
      marginTop: 12,
      paddingTop: 20,
      paddingLeft: 20,
      paddingRight: 16,
      paddingBottom: 10,
      borderRadius: radii.xxl,
      backgroundColor: colors.surfaceContainer,
    },
    scroll: {
      maxHeight: 220,
    },
    text: {
      ...mono(25, { weight: 500, tracking: 0.02, leading: 1.35 }),
      color: colors.onSurface,
    },
    longText: {
      ...mono(20, { weight: 500, tracking: 0.02, leading: 1.35 }),
      color: colors.onSurface,
    },
    actions: {
      flexDirection: "row",
      justifyContent: "flex-end",
      gap: 4,
      marginTop: 10,
    },
  });
