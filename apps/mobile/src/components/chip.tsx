import { StyleSheet, Text, View } from "react-native";
import { sans, type Theme, useStyles, useTheme } from "../theme";
import { Icon, type IconName } from "./icon";

type ChipProps = {
  label: string;
  icon?: IconName;
  tone?: "default" | "error";
};

/** Small outlined status chip. */
export function Chip({ label, icon, tone = "default" }: ChipProps) {
  const { colors } = useTheme();
  const styles = useStyles(makeStyles);
  const error = tone === "error";
  return (
    <View style={[styles.chip, error && styles.chipError]}>
      {icon ? (
        <Icon
          name={icon}
          size={18}
          color={error ? colors.errorText : colors.primary}
        />
      ) : null}
      <Text style={[styles.label, error && styles.labelError]}>{label}</Text>
    </View>
  );
}

const makeStyles = ({ colors, radii }: Theme) =>
  StyleSheet.create({
    chip: {
      flexDirection: "row",
      alignItems: "center",
      alignSelf: "flex-start",
      gap: 8,
      minHeight: 36,
      paddingLeft: 10,
      paddingRight: 14,
      borderRadius: radii.sm,
      borderWidth: 1,
      borderColor: colors.outlineVariant,
    },
    chipError: { borderColor: colors.error },
    label: {
      ...sans(13.5, { weight: 500 }),
      color: colors.onSurfaceVariant,
    },
    labelError: { color: colors.errorText },
  });
