import type { ReactNode } from "react";
import { StyleSheet, Text, View } from "react-native";
import { mono, sans, type Theme, useStyles } from "../theme";

type CodeBlockProps = {
  label: string;
  text: string;
  /** Larger, spaced text for a fingerprint. */
  fingerprint?: boolean;
  /** Action buttons under the text. */
  children?: ReactNode;
};

/** Mono text block for keys and fingerprints. */
export function CodeBlock({
  label,
  text,
  fingerprint,
  children,
}: CodeBlockProps) {
  const styles = useStyles(makeStyles);
  return (
    <View style={[styles.block, !children && styles.blockPlain]}>
      <Text style={styles.label}>{label}</Text>
      <Text
        style={[styles.text, fingerprint && styles.fingerprint]}
        numberOfLines={fingerprint ? 4 : 3}
        selectable
      >
        {text}
      </Text>
      {children ? <View style={styles.actions}>{children}</View> : null}
    </View>
  );
}

const makeStyles = ({ colors, radii }: Theme) =>
  StyleSheet.create({
    block: {
      marginTop: 14,
      paddingTop: 14,
      paddingHorizontal: 16,
      paddingBottom: 8,
      borderRadius: radii.lg,
      backgroundColor: colors.surfaceHigh,
    },
    blockPlain: { paddingBottom: 14 },
    label: {
      ...sans(12.5, { weight: 500 }),
      color: colors.onSurfaceVariant,
    },
    text: {
      ...mono(14, { tracking: 0.01, leading: 1.45 }),
      marginTop: 6,
      color: colors.onSurface,
    },
    fingerprint: { ...mono(17, { tracking: 0.06, leading: 1.45 }) },
    actions: {
      flexDirection: "row",
      gap: 4,
      marginTop: 6,
      marginHorizontal: -8,
    },
  });
