import { StyleSheet, Text, View } from "react-native";
import { type Theme, textStyles, useStyles, useTheme } from "../theme";
import { Icon, type IconName } from "./icon";
import { IconCircle } from "./icon-circle";

type StepHeadProps = { icon: IconName; title: string };

/** Centred step header: large tonal icon circle with the title under it. */
export function StepHead({ icon, title }: StepHeadProps) {
  const { colors } = useTheme();
  const styles = useStyles(makeStyles);
  return (
    <View style={styles.wrap}>
      <IconCircle>
        <Icon
          name={icon}
          size={38}
          strokeWidth={2}
          color={colors.onPrimaryContainer}
        />
      </IconCircle>
      <Text accessibilityRole="header" style={styles.title}>
        {title}
      </Text>
    </View>
  );
}

const makeStyles = ({ colors }: Theme) =>
  StyleSheet.create({
    wrap: {
      alignItems: "center",
      gap: 14,
      paddingHorizontal: 8,
      paddingBottom: 8,
    },
    title: {
      ...textStyles.dialogTitle,
      textAlign: "center",
      color: colors.onSurface,
    },
  });
