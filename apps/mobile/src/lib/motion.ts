import { useEffect, useState } from "react";
import { Animated, Easing, type EasingFunction } from "react-native";
import { reduceMotionOn, useReduceMotion } from "./reduce-motion";

export const EASE = Easing.bezier(0.2, 0, 0, 1);

/** How long after its duration a motion is ended, whether or not it reported back. */
export const SETTLE_MS = 200;

type Entrance = {
  /** False for no motion at all. */
  active?: boolean;
  easing?: EasingFunction;
};

/**
 * A value that runs from 0 to 1 once after mounting, on the native driver.
 * Null when there is no motion or it is over: draw without any animated style
 * then, so nothing can be left part way.
 */
export function useEntrance(
  duration: number,
  { active = true, easing = EASE }: Entrance = {},
): Animated.Value | null {
  const [value] = useState(() => new Animated.Value(0));
  const [settled, setSettled] = useState(() => !active || reduceMotionOn());
  const reduce = useReduceMotion();
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs once per mount
  useEffect(() => {
    if (settled) return;
    const run = Animated.timing(value, {
      toValue: 1,
      duration,
      easing,
      useNativeDriver: true,
    });
    run.start();
    // By the clock, so an interrupted or silent animation still ends.
    const timer = setTimeout(() => setSettled(true), duration + SETTLE_MS);
    return () => {
      clearTimeout(timer);
      run.stop();
    };
  }, [settled]);
  return settled || reduce ? null : value;
}
