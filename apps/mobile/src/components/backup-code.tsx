import { Fragment } from "react";
import { StyleSheet, Text, View } from "react-native";
import { mono, type Theme, useStyles } from "../theme";

type BackupCodeProps = {
  /** Groups of digits joined by "-", for example nine groups of four. */
  code: string;
};

const PER_ROW = 3;

/** The backup code as numbered tiles, three to a row, with a dash after every group but the last. */
export function BackupCode({ code }: BackupCodeProps) {
  const styles = useStyles(makeStyles);
  const groups = code.split("-");
  const rows: { start: number; groups: string[] }[] = [];
  for (let start = 0; start < groups.length; start += PER_ROW) {
    rows.push({ start, groups: groups.slice(start, start + PER_ROW) });
  }
  return (
    <View style={styles.grid} accessibilityLabel="Backup code">
      {rows.map((row) => (
        <View key={`row-${row.start}`} style={styles.row}>
          {row.groups.map((group, c) => {
            const index = row.start + c;
            const last = index === groups.length - 1;
            return (
              <Fragment key={`group-${index}`}>
                <View style={styles.cell}>
                  <Text style={styles.number}>{index + 1}</Text>
                  <Text style={styles.digits}>{group}</Text>
                </View>
                {last ? (
                  <View style={styles.dashSlot} />
                ) : (
                  <View style={styles.dashSlot}>
                    <Text style={styles.dash}>-</Text>
                  </View>
                )}
              </Fragment>
            );
          })}
        </View>
      ))}
    </View>
  );
}

const makeStyles = ({ colors }: Theme) =>
  StyleSheet.create({
    grid: { gap: 10 },
    row: { flexDirection: "row", alignItems: "center", gap: 6 },
    cell: {
      flex: 1,
      minHeight: 64,
      borderRadius: 16,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: colors.primaryContainer,
    },
    number: {
      position: "absolute",
      top: 6,
      left: 9,
      ...mono(11, { weight: 500 }),
      color: colors.onPrimaryContainer,
      opacity: 0.6,
    },
    digits: {
      ...mono(22, { weight: 600, tracking: 0.06 }),
      color: colors.onPrimaryContainer,
    },
    dashSlot: { width: 8, alignItems: "center" },
    dash: {
      ...mono(22, { weight: 600 }),
      color: colors.onSurfaceVariant,
    },
  });
