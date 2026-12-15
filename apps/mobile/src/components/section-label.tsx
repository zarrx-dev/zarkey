import { StyleSheet, Text } from "react-native";
import { sans, type Theme, useStyles } from "../theme";

type SectionLabelProps = { text: string };

export function SectionLabel({ text }: SectionLabelProps) {
  const styles = useStyles(makeStyles);
  return <Text style={styles.label}>{text}</Text>;
}

const makeStyles = ({ colors }: Theme) =>
  StyleSheet.create({
    label: {
      ...sans(14, { weight: 600 }),
      color: colors.onSurfaceVariant,
      marginTop: 16,
      paddingHorizontal: 16,
    },
  });
