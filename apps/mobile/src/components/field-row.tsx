import type { ReactNode } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { mono, sans, type Theme, useStyles, useTheme } from "../theme";
import { Icon, type IconName } from "./icon";
import { RowBase } from "./row-base";

type FieldRowProps = {
  label: string;
  value?: string;
  icon?: IconName;
  /** masked spaces out the dots, mono uses the code font, code is the big one-time code. */
  kind?: "masked" | "mono" | "code";
  onPress?: () => void;
  accessibilityLabel?: string;
  /** Trailing buttons or an OtpRing. */
  children?: ReactNode;
  /** Full-width content under the value, such as a strength bar. */
  below?: ReactNode;
  /** Small text at the end of the row, such as "8 lines". */
  count?: string;
  /** A multiline value drawn one tappable monospace line per row; replaces `value`. */
  lines?: string[];
  onLinePress?: (index: number) => void;
  /** Index of the line that was just copied. */
  copiedLine?: number | null;
};

/** One field of an entry: label over value, actions at the end. */
export function FieldRow({
  label,
  value,
  icon = "key",
  kind,
  onPress,
  accessibilityLabel,
  children,
  below,
  count,
  lines,
  onLinePress,
  copiedLine,
}: FieldRowProps) {
  const { colors } = useTheme();
  const styles = useStyles(makeStyles);
  return (
    <RowBase
      minHeight={60}
      onPress={onPress}
      accessibilityLabel={accessibilityLabel}
      style={lines ? { ...styles.row, ...styles.rowLines } : styles.row}
    >
      <Icon name={icon} color={colors.primary} />
      <View style={styles.text}>
        <Text style={styles.label}>{label}</Text>
        {lines ? (
          <View style={styles.lines}>
            {lines.map((line, index) => (
              <Pressable
                // biome-ignore lint/suspicious/noArrayIndexKey: lines can repeat; the list is static for one render
                key={`${index}-${line}`}
                accessibilityRole="button"
                accessibilityLabel={`Copy line ${index + 1}`}
                onPress={() => onLinePress?.(index)}
                android_ripple={{ color: colors.ripple }}
                style={[
                  styles.line,
                  index > 0 && copiedLine !== index && copiedLine !== index - 1
                    ? styles.lineRule
                    : null,
                  copiedLine === index ? styles.lineCopied : null,
                ]}
              >
                <Text
                  style={[
                    styles.lineText,
                    copiedLine === index ? styles.lineTextCopied : null,
                  ]}
                >
                  {line}
                </Text>
              </Pressable>
            ))}
          </View>
        ) : (
          <Text
            style={[
              styles.value,
              kind === "masked" && styles.masked,
              kind === "mono" && styles.mono,
              kind === "code" && styles.code,
            ]}
          >
            {value}
          </Text>
        )}
      </View>
      {count ? <Text style={styles.count}>{count}</Text> : null}
      {children ? <View style={styles.trail}>{children}</View> : null}
      {below ? <View style={styles.below}>{below}</View> : null}
    </RowBase>
  );
}

const makeStyles = ({ colors }: Theme) =>
  StyleSheet.create({
    row: {
      flexWrap: "wrap",
      paddingVertical: 6,
      paddingRight: 8,
      rowGap: 4,
    },
    text: { flex: 1, minWidth: 0 },
    label: {
      ...sans(12.5, { weight: 500, leading: 1.2 }),
      color: colors.onSurfaceVariant,
    },
    value: {
      ...sans(16.5, { leading: 1.25 }),
      color: colors.onSurface,
      marginTop: 1,
    },
    masked: { letterSpacing: 0.14 * 16.5 },
    mono: mono(16, { tracking: 0.02 }),
    code: {
      ...sans(28, { weight: 500, axis: "code", tracking: 0.05, leading: 1.25 }),
      fontVariant: ["tabular-nums"],
    },
    rowLines: { alignItems: "flex-start", paddingTop: 10, paddingBottom: 8 },
    count: {
      ...sans(14),
      color: colors.onSurfaceVariant,
      fontVariant: ["tabular-nums"],
    },
    lines: { marginTop: 4, marginLeft: -8 },
    line: {
      minHeight: 38,
      paddingHorizontal: 8,
      justifyContent: "center",
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: "transparent",
    },
    lineRule: { borderTopColor: colors.outlineVariant },
    lineCopied: { backgroundColor: colors.primaryContainer, borderRadius: 8 },
    lineText: { ...mono(17, { tracking: 0.04 }), color: colors.onSurface },
    lineTextCopied: { color: colors.onPrimaryContainer },
    trail: { flexDirection: "row", alignItems: "center", gap: 2 },
    below: { flexBasis: "100%", paddingRight: 8, paddingBottom: 4 },
  });
