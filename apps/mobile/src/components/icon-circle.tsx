import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { type Theme, useStyles } from "../theme";

type IconCircleProps = {
  children: ReactNode;
  /** Red tone for failures. */
  bad?: boolean;
};

/** Large tonal circle that holds an icon or a spinner. */
export function IconCircle({ children, bad }: IconCircleProps) {
  const styles = useStyles(makeStyles);
  return <View style={[styles.icon, bad && styles.bad]}>{children}</View>;
}

const makeStyles = ({ colors }: Theme) =>
  StyleSheet.create({
    icon: {
      width: 72,
      height: 72,
      borderRadius: 36,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: colors.primaryContainer,
    },
    bad: { backgroundColor: colors.errorContainer },
  });
