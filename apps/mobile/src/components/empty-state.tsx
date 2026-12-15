import type { ReactNode } from "react";
import { StyleSheet, Text, View } from "react-native";
import { sans, type Theme, useStyles } from "../theme";
import { SiteTile, type SiteTileKind } from "./site-tile";

type EmptyStateProps = {
  title: string;
  text?: string;
  kind?: SiteTileKind;
  /** Buttons stacked under the text. */
  children?: ReactNode;
};

export function EmptyState({
  title,
  text,
  kind = "vault",
  children,
}: EmptyStateProps) {
  const styles = useStyles(makeStyles);
  return (
    <View style={styles.wrap}>
      <SiteTile kind={kind} size="xl" />
      <Text accessibilityRole="header" style={styles.title}>
        {title}
      </Text>
      {text ? <Text style={styles.text}>{text}</Text> : null}
      {children ? <View style={styles.actions}>{children}</View> : null}
    </View>
  );
}

const makeStyles = ({ colors }: Theme) =>
  StyleSheet.create({
    wrap: {
      flex: 1,
      alignItems: "center",
      justifyContent: "center",
      gap: 12,
      paddingHorizontal: 32,
    },
    title: {
      ...sans(28, {
        weight: 600,
        axis: "headline",
        tracking: -0.01,
        leading: 1.1,
      }),
      marginTop: 12,
      textAlign: "center",
      color: colors.onSurface,
    },
    text: {
      ...sans(16, { leading: 1.45 }),
      maxWidth: 320,
      textAlign: "center",
      color: colors.onSurfaceVariant,
    },
    actions: { width: "100%", maxWidth: 320, gap: 12, marginTop: 16 },
  });
