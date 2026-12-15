import { useEffect, useRef } from "react";
import { Animated, Easing, StyleSheet, Text, View } from "react-native";
import Svg, { Path } from "react-native-svg";
import {
  mono,
  sans,
  type Theme,
  textStyles,
  useStyles,
  useTheme,
} from "../theme";
import { Chip } from "./chip";
import { Icon, type IconName } from "./icon";
import { IconCircle } from "./icon-circle";

export type ResultState =
  | "approved"
  | "ok"
  | "denied"
  | "failed"
  | "expired"
  | "working";

type ResultProps = {
  state?: ResultState;
  title: string;
  text?: string;
  /** Show the text in the mono font, for paths and errors. */
  monoText?: boolean;
  /** Red chip under the text. */
  chip?: string;
};

const icons: Record<Exclude<ResultState, "working">, IconName> = {
  approved: "check",
  ok: "check",
  denied: "close",
  failed: "alert",
  expired: "clock",
};

function Spinner({ color }: { color: string }) {
  const turn = useRef(new Animated.Value(0)).current;
  useEffect(() => {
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
  }, [turn]);
  const rotate = turn.interpolate({
    inputRange: [0, 1],
    outputRange: ["0deg", "360deg"],
  });
  return (
    <Animated.View style={{ transform: [{ rotate }] }}>
      <Svg width={38} height={38} viewBox="0 0 24 24">
        <Path
          d="M12 3a9 9 0 1 1-9 9"
          fill="none"
          stroke={color}
          strokeWidth={2}
          strokeLinecap="round"
        />
      </Svg>
    </Animated.View>
  );
}

/** Outcome of an action: approved, denied, expired, failed or still working. */
export function Result({
  state = "approved",
  title,
  text,
  monoText,
  chip,
}: ResultProps) {
  const { colors } = useTheme();
  const styles = useStyles(makeStyles);
  const bad = state === "denied" || state === "expired" || state === "failed";
  const fg = bad ? colors.onErrorContainer : colors.onPrimaryContainer;
  return (
    <View style={styles.wrap}>
      <IconCircle bad={bad}>
        {state === "working" ? (
          <Spinner color={fg} />
        ) : (
          <Icon name={icons[state]} size={38} strokeWidth={2} color={fg} />
        )}
      </IconCircle>
      <View style={styles.body}>
        <Text accessibilityRole="header" style={styles.title}>
          {title}
        </Text>
        {text ? (
          <Text style={[styles.text, monoText && styles.mono]}>{text}</Text>
        ) : null}
        {chip ? (
          <View style={styles.chip}>
            <Chip icon="alert" tone="error" label={chip} />
          </View>
        ) : null}
      </View>
    </View>
  );
}

const makeStyles = ({ colors }: Theme) =>
  StyleSheet.create({
    wrap: { alignItems: "center", gap: 14, paddingHorizontal: 8 },
    body: { alignItems: "center" },
    title: {
      ...textStyles.sheetTitle,
      textAlign: "center",
      color: colors.onSurface,
    },
    text: {
      ...sans(15, { leading: 1.45 }),
      marginTop: 6,
      textAlign: "center",
      color: colors.onSurfaceVariant,
    },
    mono: mono(13.5),
    chip: { marginTop: 12 },
  });
