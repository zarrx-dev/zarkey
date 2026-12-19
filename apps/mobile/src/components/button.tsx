import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  View,
  type ViewStyle,
} from "react-native";
import { sans, type Theme, useStyles, useTheme } from "../theme";
import { Icon, type IconName } from "./icon";

export type ButtonVariant =
  | "filled"
  | "tonal"
  | "outlined"
  | "text"
  | "danger"
  | "danger-outlined"
  | "danger-text";

type ButtonProps = {
  label: string;
  onPress?: () => void;
  variant?: ButtonVariant;
  icon?: IconName;
  small?: boolean;
  large?: boolean;
  /** Stretch to the full width. */
  full?: boolean;
  /** Share the row equally with other grown buttons. */
  grow?: boolean;
  disabled?: boolean;
  /** Show a spinner in place of the label; the button does not react meanwhile. */
  busy?: boolean;
  style?: ViewStyle;
};

export function Button({
  label,
  onPress,
  variant = "filled",
  icon,
  small,
  large,
  full,
  grow,
  disabled,
  busy,
  style,
}: ButtonProps) {
  const { colors, radii } = useTheme();
  const styles = useStyles(makeStyles);

  const fg = disabled ? colors.disabledFg : foreground(variant, colors);
  const isText = variant === "text" || variant === "danger-text";
  const radius = disabled ? radii.pill : large ? 28 : 24;

  // The wrapper carries the pill clip: Android only rounds the ripple of a
  // Pressable that has a background, so outlined and text variants need it.
  return (
    <View
      style={[
        styles.wrap,
        { borderRadius: radius },
        full && styles.full,
        grow && styles.grow,
        style,
      ]}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ disabled: !!disabled }}
        disabled={disabled || busy}
        onPress={onPress}
        android_ripple={{ color: colors.ripple }}
        style={[
          styles.base,
          (full || grow) && styles.fill,
          large && styles.large,
          small && styles.small,
          isText && styles.textPad,
          styles[variant],
          disabled && styles.disabled,
        ]}
      >
        {busy ? (
          <ActivityIndicator color={fg} />
        ) : icon ? (
          <Icon name={icon} size={large ? 24 : 20} color={fg} />
        ) : null}
        <Text
          style={[
            styles.label,
            large && styles.labelLarge,
            small && styles.labelSmall,
            { color: fg },
          ]}
          numberOfLines={1}
        >
          {label}
        </Text>
      </Pressable>
    </View>
  );
}

function foreground(variant: ButtonVariant, colors: Theme["colors"]): string {
  switch (variant) {
    case "filled":
      return colors.onPrimary;
    case "tonal":
      return colors.onSecondaryContainer;
    case "outlined":
      return colors.onSurface;
    case "text":
      return colors.primary;
    case "danger":
      return colors.onError;
    case "danger-outlined":
    case "danger-text":
      return colors.errorText;
  }
}

const makeStyles = ({ colors, radii }: Theme) =>
  StyleSheet.create({
    // A row, so the Pressable's flexGrow only fills the width.
    wrap: {
      flexDirection: "row",
      overflow: "hidden",
      alignSelf: "flex-start",
    },
    // Only full and grow buttons fill the wrapper; others hug their content.
    fill: { flexGrow: 1 },
    base: {
      minHeight: 48,
      paddingHorizontal: 24,
      borderRadius: 24,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 8,
      overflow: "hidden",
    },
    large: { minHeight: 56, borderRadius: 28 },
    small: { minHeight: 44, paddingHorizontal: 20 },
    textPad: { paddingHorizontal: 14 },
    full: { alignSelf: "stretch" },
    grow: { flex: 1, alignSelf: "auto" },
    label: sans(15.5, { weight: 600, axis: "label" }),
    labelLarge: { fontSize: 16.5 },
    labelSmall: { fontSize: 15 },
    filled: { backgroundColor: colors.primary },
    tonal: { backgroundColor: colors.secondaryContainer },
    outlined: { borderWidth: 1, borderColor: colors.outline },
    text: {},
    danger: { backgroundColor: colors.error },
    "danger-outlined": { borderWidth: 1, borderColor: colors.error },
    "danger-text": {},
    disabled: {
      backgroundColor: colors.disabledBg,
      borderColor: colors.transparent,
      borderRadius: radii.pill,
    },
  });
