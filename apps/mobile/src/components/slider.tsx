import { useRef, useState } from "react";
import { PanResponder, StyleSheet, Text, View } from "react-native";
import { mono, sans, type Theme, useStyles } from "../theme";

type SliderProps = {
  label: string;
  min: number;
  max: number;
  value: number;
  onChange: (value: number) => void;
  step?: number;
};

const thumb = 28;

/** Slider with the value in mono beside the label. */
export function Slider({
  label,
  min,
  max,
  value,
  onChange,
  step = 1,
}: SliderProps) {
  const styles = useStyles(makeStyles);
  const [width, setWidth] = useState(0);
  const latest = useRef({ min, max, step, width, onChange });
  latest.current = { min, max, step, width, onChange };

  const setFromX = (x: number) => {
    const {
      min: lo,
      max: hi,
      step: stp,
      width: w,
      onChange: emit,
    } = latest.current;
    if (w <= 0) return;
    const ratio = Math.min(1, Math.max(0, x / w));
    const raw = lo + ratio * (hi - lo);
    emit(Math.min(hi, Math.max(lo, Math.round(raw / stp) * stp)));
  };

  const responder = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: (event) => setFromX(event.nativeEvent.locationX),
      onPanResponderMove: (event) => setFromX(event.nativeEvent.locationX),
    }),
  ).current;

  const percent = (100 * (value - min)) / (max - min);

  return (
    <View>
      <View style={styles.top}>
        <Text style={styles.label}>{label}</Text>
        <Text style={styles.value}>{value}</Text>
      </View>
      <View
        accessibilityRole="adjustable"
        accessibilityLabel={label}
        accessibilityValue={{ min, max, now: value }}
        accessibilityActions={[{ name: "increment" }, { name: "decrement" }]}
        onAccessibilityAction={(event) => {
          const next =
            value +
            (event.nativeEvent.actionName === "increment" ? step : -step);
          onChange(Math.min(max, Math.max(min, next)));
        }}
        onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
        style={styles.track}
        {...responder.panHandlers}
      >
        <View style={styles.rail} pointerEvents="none" />
        <View
          style={[styles.fill, { width: `${percent}%` }]}
          pointerEvents="none"
        />
        <View
          pointerEvents="none"
          style={[styles.thumbRing, { left: `${percent}%` }]}
        >
          <View style={styles.thumb} />
        </View>
      </View>
      <View style={styles.ends}>
        <Text style={styles.endText}>{min}</Text>
        <Text style={styles.endText}>{max}</Text>
      </View>
    </View>
  );
}

const makeStyles = ({ colors }: Theme) =>
  StyleSheet.create({
    top: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
    },
    label: { ...sans(16.5, { weight: 600 }), color: colors.onSurface },
    value: { ...mono(16.5, { weight: 500 }), color: colors.onSurface },
    track: { height: 44, justifyContent: "center" },
    rail: {
      position: "absolute",
      left: 0,
      right: 0,
      top: 16,
      height: 12,
      borderRadius: 6,
      backgroundColor: colors.outlineVariant,
    },
    fill: {
      position: "absolute",
      left: 0,
      top: 16,
      height: 12,
      borderRadius: 6,
      backgroundColor: colors.primary,
    },
    thumbRing: {
      position: "absolute",
      top: 4,
      width: thumb + 8,
      height: thumb + 8,
      marginLeft: -(thumb + 8) / 2,
      borderRadius: (thumb + 8) / 2,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: colors.surfaceContainer,
    },
    thumb: {
      width: thumb,
      height: thumb,
      borderRadius: thumb / 2,
      backgroundColor: colors.primary,
    },
    ends: { flexDirection: "row", justifyContent: "space-between" },
    endText: { ...sans(12.5), color: colors.onSurfaceVariant },
  });
