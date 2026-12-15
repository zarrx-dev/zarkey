import { useEffect, useRef, useState } from "react";
import {
  AccessibilityInfo,
  Animated,
  Easing,
  Pressable,
  StyleSheet,
} from "react-native";
import { Icon } from "../../components/icon";
import { useStyles, useTheme } from "../../theme";

type SyncButtonProps = { syncing: boolean; onPress: () => void };

/** Round sync icon button; the icon turns while syncing. */
export function SyncButton({ syncing, onPress }: SyncButtonProps) {
  const { colors } = useTheme();
  const styles = useStyles(makeStyles);
  const turn = useRef(new Animated.Value(0)).current;
  const [reduceMotion, setReduceMotion] = useState(false);

  useEffect(() => {
    void AccessibilityInfo.isReduceMotionEnabled().then(setReduceMotion);
    const sub = AccessibilityInfo.addEventListener(
      "reduceMotionChanged",
      setReduceMotion,
    );
    return () => sub.remove();
  }, []);

  useEffect(() => {
    if (!syncing || reduceMotion) {
      turn.setValue(0);
      return;
    }
    const loop = Animated.loop(
      Animated.timing(turn, {
        toValue: 1,
        duration: 1100,
        easing: Easing.linear,
        useNativeDriver: true,
      }),
    );
    loop.start();
    return () => loop.stop();
  }, [syncing, reduceMotion, turn]);

  const rotate = turn.interpolate({
    inputRange: [0, 1],
    outputRange: ["0deg", "360deg"],
  });

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={syncing ? "Syncing" : "Sync now"}
      accessibilityState={{ disabled: syncing, busy: syncing }}
      disabled={syncing}
      onPress={onPress}
      android_ripple={{ color: colors.ripple, borderless: true, radius: 24 }}
      style={styles.button}
    >
      <Animated.View style={{ transform: [{ rotate }] }}>
        <Icon name="sync" color={colors.primary} />
      </Animated.View>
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
