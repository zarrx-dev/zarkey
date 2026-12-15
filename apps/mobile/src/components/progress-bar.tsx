import { StyleSheet, View } from "react-native";
import { type Theme, useStyles } from "../theme";

type ProgressBarProps = {
  /** 0 to 100. */
  value: number;
};

/** Thin 4 px progress line. */
export function ProgressBar({ value }: ProgressBarProps) {
  const styles = useStyles(makeStyles);
  const percent = Math.min(100, Math.max(0, value));
  return (
    <View
      accessibilityRole="progressbar"
      accessibilityValue={{ min: 0, max: 100, now: percent }}
      style={styles.track}
    >
      <View style={[styles.fill, { width: `${percent}%` }]} />
    </View>
  );
}

const makeStyles = ({ colors }: Theme) =>
  StyleSheet.create({
    track: {
      height: 4,
      marginTop: 4,
      borderRadius: 2,
      backgroundColor: colors.outlineVariant,
      overflow: "hidden",
    },
    fill: {
      height: "100%",
      borderRadius: 2,
      backgroundColor: colors.primary,
    },
  });
