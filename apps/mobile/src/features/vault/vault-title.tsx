import { useIsFocused } from "expo-router";
import { type ReactNode, useEffect, useState } from "react";
import {
  Animated,
  Easing,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { SETTLE_MS } from "../../lib/motion";
import { reduceMotionOn } from "../../lib/reduce-motion";
import { useSession } from "../../lib/session";
import { sans, type Theme, touch, useStyles } from "../../theme";
import { VaultLogo } from "./vault-logo";

type Gesture = { kind: "press" | "shake" };

const EASE_OUT = Easing.bezier(0, 0, 0.58, 1);
const EASE_IN_OUT = Easing.bezier(0.42, 0, 0.58, 1);

// Each step of a gesture as a share of its whole time.
const GESTURES = {
  press: { duration: 320, easing: EASE_OUT, steps: [0.4, 0.35, 0.25] },
  shake: {
    duration: 360,
    easing: EASE_IN_OUT,
    steps: [0.25, 0.35, 0.25, 0.15],
  },
};

/** The logo's answer to a tap, played once on the native driver. */
function useGesture() {
  const [value] = useState(() => new Animated.Value(0));
  const [gesture, setGesture] = useState<Gesture | null>(null);

  useEffect(() => {
    if (!gesture) return;
    const { duration, easing, steps } = GESTURES[gesture.kind];
    value.setValue(0);
    const run = Animated.sequence(
      steps.map((share, index) =>
        Animated.timing(value, {
          toValue: index + 1,
          duration: duration * share,
          easing,
          useNativeDriver: true,
        }),
      ),
    );
    run.start();
    // By the clock, so an interrupted or silent animation still ends.
    const timer = setTimeout(() => setGesture(null), duration + SETTLE_MS);
    return () => {
      clearTimeout(timer);
      run.stop();
    };
  }, [gesture, value]);

  const style =
    gesture?.kind === "press"
      ? {
          transform: [
            {
              scale: value.interpolate({
                inputRange: [0, 1, 2, 3],
                outputRange: [1, 0.86, 1.05, 1],
              }),
            },
          ],
        }
      : gesture?.kind === "shake"
        ? {
            transform: [
              {
                rotate: value.interpolate({
                  inputRange: [0, 1, 2, 3, 4],
                  outputRange: ["0deg", "-9deg", "7deg", "-3deg", "0deg"],
                }),
              },
            ],
          }
        : undefined;

  const play = (kind: Gesture["kind"]) => {
    if (!reduceMotionOn()) setGesture({ kind });
  };

  return { style, play };
}

/** The vault's title: the logo, which shows the lock state and locks on a tap, and the name. */
export function VaultTitle({ children }: { children?: ReactNode }) {
  const styles = useStyles(makeStyles);
  const { unlocked, foreground, lock } = useSession();
  const inFront = useIsFocused() && foreground;
  const { style, play } = useGesture();
  // The picture follows the lock only while it can be seen, so it changes in view.
  const [open, setOpen] = useState(unlocked);
  useEffect(() => {
    if (inFront) setOpen(unlocked);
  }, [inFront, unlocked]);

  return (
    <View style={styles.bar}>
      <Pressable
        accessibilityRole={unlocked ? "button" : "image"}
        accessibilityLabel={unlocked ? "Lock now" : "Locked"}
        onPress={() => {
          if (!unlocked) {
            play("shake");
            return;
          }
          play("press");
          lock();
        }}
        style={styles.tap}
      >
        <Animated.View style={style}>
          <VaultLogo open={open} size={30} />
        </Animated.View>
      </Pressable>
      <Text accessibilityRole="header" numberOfLines={1} style={styles.name}>
        Zarkey
      </Text>
      {children ? <View style={styles.end}>{children}</View> : null}
    </View>
  );
}

const makeStyles = ({ colors }: Theme) =>
  StyleSheet.create({
    bar: {
      minHeight: 56,
      flexDirection: "row",
      alignItems: "center",
      gap: 2,
      paddingLeft: 14,
      paddingRight: 16,
    },
    tap: {
      width: touch,
      height: touch,
      alignItems: "center",
      justifyContent: "center",
    },
    name: {
      ...sans(20, { weight: 600, axis: "label", leading: 1.2 }),
      color: colors.onSurface,
      flexShrink: 1,
    },
    end: {
      marginLeft: "auto",
      flexDirection: "row",
      alignItems: "center",
    },
  });
