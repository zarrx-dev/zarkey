import { Pressable, StyleSheet } from "react-native";
import { useStyles, useTheme } from "../theme";
import { Icon, type IconName } from "./icon";

type IconButtonProps = {
  icon: IconName;
  label: string;
  onPress?: () => void;
  color?: string;
  size?: number;
  disabled?: boolean;
};

/** 48 px round icon button. */
export function IconButton({
  icon,
  label,
  onPress,
  color,
  size = 24,
  disabled,
}: IconButtonProps) {
  const { colors } = useTheme();
  const styles = useStyles(makeStyles);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      disabled={disabled}
      onPress={onPress}
      android_ripple={{ color: colors.ripple, borderless: true, radius: 24 }}
      style={styles.button}
    >
      <Icon
        name={icon}
        size={size}
        color={
          disabled ? colors.disabledFg : (color ?? colors.onSurfaceVariant)
        }
      />
    </Pressable>
  );
}

const makeStyles = () =>
  StyleSheet.create({
    button: {
      width: 48,
      height: 48,
      borderRadius: 24,
      alignItems: "center",
      justifyContent: "center",
    },
  });
