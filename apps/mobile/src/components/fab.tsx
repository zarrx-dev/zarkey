import { useCallback, useEffect, useRef, useState } from "react";
import {
  AccessibilityInfo,
  Animated,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { sans, type Theme, useStyles, useTheme } from "../theme";
import { Icon, type IconName } from "./icon";

const SHRINK_AFTER = 24;
const DURATION = 200;
const LABEL_GAP = 12;
const PAD_RIGHT = 20;
const PAD_RIGHT_COMPACT = 16;

type FabProps = {
  label: string;
  icon?: IconName;
  onPress?: () => void;
  /** Pin to the bottom right of the parent. On by default. */
  floating?: boolean;
  /** Round icon-only button. The label stays as the accessibility label. */
  compact?: boolean;
};

/** True while the system asks for less motion. */
export function useReduceMotion(): boolean {
  const [reduce, setReduce] = useState(false);
  useEffect(() => {
    let alive = true;
    void AccessibilityInfo.isReduceMotionEnabled().then((on) => {
      if (alive) setReduce(on);
    });
    const sub = AccessibilityInfo.addEventListener(
      "reduceMotionChanged",
      setReduce,
    );
    return () => {
      alive = false;
      sub.remove();
    };
  }, []);
  return reduce;
}

/**
 * Collapse state for a Fab above a scrolling list: compact once scrolled past
 * a little, or on any downward scroll; extended again at the top and on upward scroll.
 */
export function useFabCollapse() {
  const [compact, setCompact] = useState(false);
  const last = useRef(0);
  const onScroll = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      const y = Math.max(0, event.nativeEvent.contentOffset.y);
      const delta = y - last.current;
      last.current = y;
      if (y <= SHRINK_AFTER) setCompact(false);
      else if (delta > 0) setCompact(true);
      else if (delta < 0) setCompact(false);
    },
    [],
  );
  return { compact, onScroll };
}

/** Extended floating action button that can collapse to a round icon button. */
export function Fab({
  label,
  icon = "plus",
  onPress,
  floating = true,
  compact = false,
}: FabProps) {
  const { colors, shadows } = useTheme();
  const styles = useStyles(makeStyles);
  const reduceMotion = useReduceMotion();
  const progress = useRef(new Animated.Value(compact ? 1 : 0)).current;
  const [labelWidth, setLabelWidth] = useState(0);

  useEffect(() => {
    const to = compact ? 1 : 0;
    if (reduceMotion) {
      progress.setValue(to);
      return;
    }
    Animated.timing(progress, {
      toValue: to,
      duration: DURATION,
      useNativeDriver: false,
    }).start();
  }, [compact, reduceMotion, progress]);

  const measured = labelWidth > 0;
  const labelBox = measured
    ? {
        width: progress.interpolate({
          inputRange: [0, 1],
          outputRange: [labelWidth, 0],
        }),
        marginLeft: progress.interpolate({
          inputRange: [0, 1],
          outputRange: [LABEL_GAP, 0],
        }),
      }
    : { marginLeft: LABEL_GAP };

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      android_ripple={{ color: colors.ripple }}
      style={[
        styles.fab,
        { boxShadow: shadows.one },
        floating && styles.floating,
      ]}
    >
      <Animated.View
        style={[
          styles.inner,
          {
            paddingRight: progress.interpolate({
              inputRange: [0, 1],
              outputRange: [PAD_RIGHT, PAD_RIGHT_COMPACT],
            }),
          },
        ]}
      >
        <Icon name={icon} color={colors.onPrimary} />
        <Animated.View
          style={[
            styles.labelBox,
            labelBox,
            { opacity: Animated.subtract(1, progress) },
          ]}
        >
          <Animated.Text
            numberOfLines={1}
            style={[styles.label, measured && { width: labelWidth }]}
          >
            {label}
          </Animated.Text>
        </Animated.View>
        <View
          pointerEvents="none"
          importantForAccessibility="no-hide-descendants"
          accessibilityElementsHidden
          style={styles.measureBox}
        >
          <Text
            style={styles.label}
            onLayout={(e) => {
              const w = Math.ceil(e.nativeEvent.layout.width);
              if (w > 0) setLabelWidth((prev) => (prev === w ? prev : w));
            }}
          >
            {label}
          </Text>
        </View>
      </Animated.View>
    </Pressable>
  );
}

const makeStyles = ({ colors }: Theme) =>
  StyleSheet.create({
    fab: {
      minHeight: 56,
      minWidth: 56,
      justifyContent: "center",
      borderRadius: 18,
      backgroundColor: colors.primary,
      alignSelf: "flex-start",
    },
    inner: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      minHeight: 56,
      paddingLeft: 16,
    },
    floating: { position: "absolute", right: 16, bottom: 16 },
    labelBox: { flexDirection: "row", overflow: "hidden" },
    measureBox: {
      position: "absolute",
      left: 0,
      top: 0,
      width: 2000,
      flexDirection: "row",
      alignItems: "flex-start",
      opacity: 0,
    },
    label: {
      ...sans(16, { weight: 600, axis: "label" }),
      color: colors.onPrimary,
      flexShrink: 0,
    },
  });
