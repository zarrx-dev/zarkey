import { useFocusEffect } from "expo-router";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  Animated,
  AppState,
  Easing,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";
import Svg, { Defs, LinearGradient, Path, Rect, Stop } from "react-native-svg";
import {
  brandIconBySlug,
  brandsReady,
  scheduleBrandLoad,
  subscribeBrands,
} from "../../lib/brand-icons";
import {
  type CardNetwork,
  cardNetwork,
  groupByNetwork,
  maskCardNumber,
} from "../../lib/entry-type";
import { mono, sans, type Theme, useStyles, useTheme } from "../../theme";

const FLIP_MS = 500;
const AUTO_BACK_MS = 30_000;

const SLUGS: Record<Exclude<CardNetwork, "rupay">, string> = {
  visa: "visa",
  mastercard: "mastercard",
  amex: "americanexpress",
  discover: "discover",
  diners: "dinersclub",
  jcb: "jcb",
};

/** A hex colour mixed with black: share 0.45 keeps 45% of the colour. */
function darken(hex: string, share: number): string {
  const value = hex.replace("#", "");
  const channel = (start: number) =>
    Math.round(Number.parseInt(value.slice(start, start + 2), 16) * share)
      .toString(16)
      .padStart(2, "0");
  return `#${channel(0)}${channel(2)}${channel(4)}`;
}

type PayCardProps = {
  name: string;
  number: string;
  holder: string;
  expiry: string;
  cvv: string;
  showNumber: boolean;
};

function NetworkLogo({ network }: { network: CardNetwork | null }) {
  const styles = useStyles(makeStyles);
  const ready = useSyncExternalStore(subscribeBrands, brandsReady);
  useEffect(scheduleBrandLoad, []);
  if (!network) return null;
  if (network === "rupay") return <Text style={styles.rupay}>RuPay</Text>;
  const icon = ready ? brandIconBySlug(SLUGS[network]) : null;
  if (!icon) return <View style={styles.logo} />;
  return (
    <Svg
      width={52}
      height={28}
      viewBox="0 0 24 24"
      preserveAspectRatio="xMaxYMid meet"
    >
      <Path d={icon.path} fill="#fff" />
    </Svg>
  );
}

/** The card's teal gradient, drawn behind the content of a face. */
function Backdrop({ width, height }: { width: number; height: number }) {
  const { colors } = useTheme();
  if (!width || !height) return null;
  return (
    <Svg
      width={width}
      height={height}
      style={StyleSheet.absoluteFill}
      pointerEvents="none"
    >
      <Defs>
        <LinearGradient id="card" x1="0" y1="0" x2="1" y2="1">
          <Stop offset="0" stopColor={colors.primary} />
          <Stop offset="1" stopColor={darken(colors.primary, 0.45)} />
        </LinearGradient>
      </Defs>
      <Rect
        x={0}
        y={0}
        width={width}
        height={height}
        rx={18}
        ry={18}
        fill="url(#card)"
      />
    </Svg>
  );
}

/** A payment card that flips on tap to show the CVV on its back. */
export function PayCard({
  name,
  number,
  holder,
  expiry,
  cvv,
  showNumber,
}: PayCardProps) {
  const styles = useStyles(makeStyles);
  const progress = useRef(new Animated.Value(0)).current;
  const [flipped, setFlipped] = useState(false);
  // The back (and the CVV) only exists while the card is turned or turning to it.
  const [backMounted, setBackMounted] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });

  const flipTo = useCallback(
    (back: boolean) => {
      if (timer.current) clearTimeout(timer.current);
      timer.current = null;
      setFlipped(back);
      if (back) {
        setBackMounted(true);
        timer.current = setTimeout(() => flipTo(false), AUTO_BACK_MS);
      }
      Animated.timing(progress, {
        toValue: back ? 1 : 0,
        duration: FLIP_MS,
        easing: Easing.inOut(Easing.cubic),
        useNativeDriver: true,
      }).start(({ finished }) => {
        if (finished && !back) setBackMounted(false);
      });
    },
    [progress],
  );

  const flipBack = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    progress.stopAnimation();
    progress.setValue(0);
    setFlipped(false);
    setBackMounted(false);
  }, [progress]);

  // Back to the front when the screen loses focus or the app goes to the background.
  useFocusEffect(useCallback(() => flipBack, [flipBack]));
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (state) => {
      if (state !== "active") flipBack();
    });
    return () => subscription.remove();
  }, [flipBack]);
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );

  const front = progress.interpolate({
    inputRange: [0, 1],
    outputRange: ["0deg", "180deg"],
  });
  const back = progress.interpolate({
    inputRange: [0, 1],
    outputRange: ["180deg", "360deg"],
  });

  const network = cardNetwork(number);
  const text = number
    ? showNumber
      ? groupByNetwork(number)
      : maskCardNumber(number)
    : "";

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={
        flipped ? "Card, tap to hide CVV" : "Card, tap to show CVV"
      }
      onPress={() => flipTo(!flipped)}
      style={styles.card}
      onLayout={({ nativeEvent }) =>
        setSize({
          width: nativeEvent.layout.width,
          height: nativeEvent.layout.height,
        })
      }
    >
      <Animated.View
        style={[
          styles.face,
          { transform: [{ perspective: 1200 }, { rotateY: front }] },
        ]}
      >
        <Backdrop width={size.width} height={size.height} />
        <View style={styles.row}>
          <Text style={styles.bank} numberOfLines={1}>
            {name}
          </Text>
          <NetworkLogo network={network} />
        </View>
        <View style={styles.chip} />
        <Text
          style={styles.number}
          numberOfLines={1}
          adjustsFontSizeToFit
          minimumFontScale={0.6}
        >
          {text}
        </Text>
        <View style={[styles.row, styles.bottom]}>
          <View>
            <Text style={styles.label}>Cardholder</Text>
            <Text style={styles.value} numberOfLines={1}>
              {holder}
            </Text>
          </View>
          <View style={styles.end}>
            <Text style={styles.label}>Expires</Text>
            <Text style={styles.value}>{expiry}</Text>
          </View>
        </View>
      </Animated.View>
      <Animated.View
        pointerEvents="none"
        style={[
          styles.face,
          styles.backFace,
          { transform: [{ perspective: 1200 }, { rotateY: back }] },
        ]}
      >
        <Backdrop width={size.width} height={size.height} />
        {backMounted ? (
          <>
            <View style={styles.stripe} />
            {cvv ? (
              <View style={styles.sign}>
                <Text style={[styles.label, styles.signLabel]}>CVV</Text>
                <Text style={styles.cvv}>{cvv}</Text>
              </View>
            ) : null}
          </>
        ) : null}
      </Animated.View>
    </Pressable>
  );
}

const makeStyles = ({ radii }: Theme) => ({
  card: { marginTop: 8, aspectRatio: 1.586 },
  face: {
    position: "absolute" as const,
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    borderRadius: 18,
    padding: 18,
    paddingHorizontal: 20,
    overflow: "hidden" as const,
    backfaceVisibility: "hidden" as const,
    elevation: 4,
  },
  backFace: {
    paddingTop: 22,
    paddingBottom: 0,
    paddingLeft: 0,
    paddingRight: 0,
    paddingHorizontal: 0,
  },
  row: {
    flexDirection: "row" as const,
    justifyContent: "space-between" as const,
    alignItems: "center" as const,
  },
  bank: {
    ...sans(16, { weight: 600, tracking: 0.02 }),
    color: "#fff",
    flex: 1,
    marginRight: 12,
  },
  logo: { width: 52, height: 28 },
  rupay: { ...sans(16, { weight: 700 }), fontSize: 20, color: "#fff" },
  chip: {
    width: 42,
    height: 32,
    borderRadius: 6,
    marginTop: 16,
    backgroundColor: "#d4b45e",
  },
  number: {
    ...mono(21, { tracking: 0.08 }),
    color: "#fff",
    marginTop: "auto" as const,
  },
  bottom: { marginTop: 12, alignItems: "flex-end" as const },
  end: { alignItems: "flex-end" as const },
  label: {
    ...sans(10.5, { tracking: 0.04 }),
    color: "#fff",
    opacity: 0.75,
  },
  value: {
    ...sans(15, { weight: 500, tracking: 0.05 }),
    color: "#fff",
  },
  stripe: { height: 42, backgroundColor: "#111" },
  sign: {
    marginTop: 20,
    marginHorizontal: 20,
    height: 40,
    borderRadius: radii.xs + 2,
    backgroundColor: "rgba(255,255,255,0.88)",
    flexDirection: "row" as const,
    alignItems: "center" as const,
    justifyContent: "flex-end" as const,
    gap: 10,
    paddingHorizontal: 14,
  },
  signLabel: { color: "#111", opacity: 0.6 },
  cvv: { ...mono(18), fontStyle: "italic" as const, color: "#111" },
});
