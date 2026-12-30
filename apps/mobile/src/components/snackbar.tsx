import { type ReactNode, useEffect } from "react";
import {
  Animated,
  Pressable,
  StyleSheet,
  Text,
  View,
  type ViewStyle,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useEntrance } from "../lib/motion";
import {
  contentMaxWidth,
  sans,
  type Theme,
  useStyles,
  useTheme,
} from "../theme";
import { Icon, type IconName } from "./icon";

type SnackbarProps = {
  text: string;
  visible: boolean;
  onDismiss?: () => void;
  icon?: IconName;
  /** Milliseconds before onDismiss is called. */
  duration?: number;
  /** Extra space above the bottom edge, for screens with a nav bar. */
  offset?: number;
  /** A text button at the end of the bar. */
  action?: { label: string; onPress: () => void };
};

/** Short message pinned to the bottom of the parent. */
export function Snackbar({
  text,
  visible,
  onDismiss,
  icon = "check",
  duration = 4000,
  offset = 0,
  action,
}: SnackbarProps) {
  const { colors, shadows } = useTheme();
  const styles = useStyles(makeStyles);
  const insets = useSafeAreaInsets();

  useEffect(() => {
    if (!visible || !onDismiss) return;
    const timer = setTimeout(onDismiss, duration);
    return () => clearTimeout(timer);
  }, [visible, onDismiss, duration]);

  if (!visible) return null;
  return (
    <Rise style={[styles.wrap, { bottom: 16 + offset + insets.bottom }]}>
      <View
        accessibilityLiveRegion="polite"
        style={[styles.bar, { boxShadow: shadows.one }]}
      >
        <Icon name={icon} size={22} color={colors.glow} />
        <Text style={styles.text}>{text}</Text>
        {action ? (
          <Pressable
            accessibilityRole="button"
            onPress={action.onPress}
            // 48 dp to the finger without making the bar taller.
            hitSlop={{ top: 4, bottom: 4 }}
            style={styles.action}
          >
            <Text style={styles.actionText}>{action.label}</Text>
          </Pressable>
        ) : null}
      </View>
    </Rise>
  );
}

/** Slides up and fades in each time the message appears. */
function Rise({
  style,
  children,
}: {
  style: (ViewStyle | { bottom: number })[];
  children: ReactNode;
}) {
  const t = useEntrance(200);
  return (
    <Animated.View
      pointerEvents="box-none"
      style={[
        style,
        t && {
          opacity: t,
          transform: [
            {
              translateY: t.interpolate({
                inputRange: [0, 1],
                outputRange: [24, 0],
              }),
            },
          ],
        },
      ]}
    >
      {children}
    </Animated.View>
  );
}

const makeStyles = ({ colors, radii }: Theme) =>
  StyleSheet.create({
    wrap: {
      position: "absolute",
      left: 16,
      right: 16,
      alignItems: "center",
      zIndex: 12,
    },
    bar: {
      width: "100%",
      maxWidth: contentMaxWidth,
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      minHeight: 52,
      paddingVertical: 8,
      paddingHorizontal: 16,
      borderRadius: radii.md,
      backgroundColor: colors.inverseSurface,
    },
    text: {
      ...sans(14.5, { leading: 1.35 }),
      flex: 1,
      color: colors.inverseOnSurface,
    },
    action: {
      minHeight: 44,
      paddingHorizontal: 12,
      justifyContent: "center",
    },
    actionText: {
      ...sans(14.5, { weight: 600 }),
      color: colors.glow,
    },
  });
