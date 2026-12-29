import { type ReactNode, useEffect, useState } from "react";
import { Animated, Easing, StyleSheet, View } from "react-native";
import { EASE, SETTLE_MS, useEntrance } from "../lib/motion";
import { reduceMotionOn, useReduceMotion } from "../lib/reduce-motion";
import { useTheme } from "../theme";

// Each of these animates once, when it mounts. Render one only where motion is wanted.

const SLIDE = 28;

/** Slides 28 px into place and fades in: forward from the right, back from the left. */
export function SlideIn({
  direction,
  children,
}: {
  direction: "forward" | "back" | "none";
  children: ReactNode;
}) {
  const t = useEntrance(220, { active: direction !== "none" });
  const from = direction === "back" ? -SLIDE : SLIDE;
  return (
    <Animated.View
      style={[
        styles.fill,
        t && {
          opacity: t,
          transform: [
            {
              translateX: t.interpolate({
                inputRange: [0, 1],
                outputRange: [from, 0],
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

const overshoot = Easing.bezier(0.3, 1.6, 0.6, 1);

export function Pop({ children }: { children: ReactNode }) {
  const t = useEntrance(200, { easing: overshoot });
  return (
    <Animated.View
      style={
        t && {
          transform: [
            {
              scale: t.interpolate({
                inputRange: [0, 1],
                outputRange: [0.4, 1],
              }),
            },
          ],
        }
      }
    >
      {children}
    </Animated.View>
  );
}

/** A short drop into place. */
export function Drop({ children }: { children: ReactNode }) {
  const t = useEntrance(240);
  return (
    <Animated.View
      style={
        t && {
          opacity: t,
          transform: [
            {
              translateY: t.interpolate({
                inputRange: [0, 1],
                outputRange: [-18, 0],
              }),
            },
          ],
        }
      }
    >
      {children}
    </Animated.View>
  );
}

const GROW_MS = 240;

/**
 * Grows from no height to the height of its content, then lets go of it.
 * Driven by state, not Animated: a size run in JS is written straight to the
 * native view and can outlive the style that set it.
 */
export function Grow({ children }: { children: ReactNode }) {
  const reduce = useReduceMotion();
  const [height, setHeight] = useState(0);
  const [shown, setShown] = useState(0);
  const [done, setDone] = useState(reduceMotionOn);
  const measured = height > 0;
  const growing = !done && !reduce;

  // Ends at the natural height even if measuring or the frames never happen.
  useEffect(() => {
    const timer = setTimeout(() => setDone(true), GROW_MS + SETTLE_MS);
    return () => clearTimeout(timer);
  }, []);

  useEffect(() => {
    if (!measured || !growing) return;
    const start = Date.now();
    let frame = requestAnimationFrame(function step() {
      const part = Math.min(1, (Date.now() - start) / GROW_MS);
      setShown(EASE(part));
      if (part < 1) frame = requestAnimationFrame(step);
      else setDone(true);
    });
    return () => cancelAnimationFrame(frame);
  }, [measured, growing]);

  return (
    <View
      collapsable={false}
      style={
        growing
          ? // Never 0: a list that clips subviews may drop an empty view.
            [
              styles.clip,
              { height: Math.max(1, shown * height), opacity: shown },
            ]
          : undefined
      }
    >
      {/* Out of the flow while growing, so it measures at its natural height. */}
      <View
        collapsable={false}
        style={growing ? styles.measure : undefined}
        onLayout={(e) => setHeight(e.nativeEvent.layout.height)}
      >
        {children}
      </View>
    </View>
  );
}

/** A highlight behind the content of a row that fades away. */
export function Glow() {
  const { colors } = useTheme();
  const t = useEntrance(1100, { easing: Easing.linear });
  if (!t) return null;
  return (
    <Animated.View
      pointerEvents="none"
      style={[
        StyleSheet.absoluteFill,
        {
          backgroundColor: colors.primaryContainer,
          opacity: t.interpolate({
            inputRange: [0, 0.4, 1],
            outputRange: [1, 1, 0],
          }),
        },
      ]}
    />
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  clip: { overflow: "hidden" },
  measure: { position: "absolute", left: 0, right: 0, top: 0 },
});
