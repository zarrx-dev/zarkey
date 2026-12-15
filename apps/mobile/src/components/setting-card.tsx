import type { ReactNode } from "react";
import { StyleSheet, Text, View } from "react-native";
import { sans, type Theme, useStyles } from "../theme";

type SettingCardProps = {
  title?: string;
  children: ReactNode;
};

/** Rounded card for a control with its own layout, such as a slider. */
export function SettingCard({ title, children }: SettingCardProps) {
  const styles = useStyles(makeStyles);
  return (
    <View style={styles.card}>
      {title ? <Text style={styles.title}>{title}</Text> : null}
      <View>{children}</View>
    </View>
  );
}

const makeStyles = ({ colors, radii }: Theme) =>
  StyleSheet.create({
    card: {
      gap: 8,
      marginTop: 8,
      padding: 16,
      paddingVertical: 12,
      borderRadius: radii.xl,
      backgroundColor: colors.surfaceContainer,
    },
    title: {
      ...sans(16.5, { weight: 600, leading: 1.2 }),
      color: colors.onSurface,
    },
  });
