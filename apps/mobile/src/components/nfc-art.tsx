import Svg, { Circle, G, Path, Rect } from "react-native-svg";
import { useTheme } from "../theme";

type NfcArtProps = {
  /** nfc: key held to the back; usb and touch: key plugged in at the bottom. */
  mode?: "nfc" | "usb" | "touch";
  height?: number;
};

/** Illustration of a phone with a hardware key. */
export function NfcArt({ mode = "nfc", height = 220 }: NfcArtProps) {
  const { colors } = useTheme();
  const width = Math.round((height * 220) / 260);
  return (
    <Svg width={width} height={height} viewBox="0 0 220 260" accessible={false}>
      <Rect
        x={60}
        y={10}
        width={100}
        height={210}
        rx={20}
        fill={colors.surfaceHigh}
        stroke={colors.outline}
        strokeWidth={3}
      />
      <Rect
        x={72}
        y={22}
        width={32}
        height={32}
        rx={9}
        fill={colors.outlineVariant}
        stroke={colors.outline}
        strokeWidth={2}
      />
      {mode === "nfc" ? (
        <>
          <Path
            d="M92 84a24 24 0 0 1 36 0"
            fill="none"
            stroke={colors.primary}
            strokeWidth={4}
            strokeLinecap="round"
          />
          <Path
            d="M82 70a40 40 0 0 1 56 0"
            fill="none"
            stroke={colors.primary}
            strokeWidth={4}
            strokeLinecap="round"
            opacity={0.7}
          />
          <Path
            d="M72 56a56 56 0 0 1 76 0"
            fill="none"
            stroke={colors.primary}
            strokeWidth={4}
            strokeLinecap="round"
            opacity={0.4}
          />
          <G rotation={-16} origin="120, 130">
            <Rect
              x={62}
              y={104}
              width={116}
              height={50}
              rx={12}
              fill={colors.primaryContainer}
              stroke={colors.onPrimaryContainer}
              strokeWidth={3}
            />
            <Circle cx={84} cy={129} r={7} fill={colors.onPrimaryContainer} />
            <Rect
              x={108}
              y={123}
              width={52}
              height={12}
              rx={6}
              fill={colors.onPrimaryContainer}
              opacity={0.25}
            />
          </G>
        </>
      ) : (
        <>
          <Rect
            x={86}
            y={212}
            width={48}
            height={44}
            rx={10}
            fill={colors.primaryContainer}
            stroke={colors.onPrimaryContainer}
            strokeWidth={3}
          />
          {mode === "touch" ? (
            <>
              <Circle
                cx={110}
                cy={236}
                r={15}
                fill="none"
                stroke={colors.gold}
                strokeWidth={3}
                opacity={0.6}
              />
              <Circle
                cx={110}
                cy={236}
                r={9}
                fill={colors.gold}
                stroke={colors.onPrimaryContainer}
                strokeWidth={2}
              />
            </>
          ) : (
            <Circle cx={110} cy={236} r={6} fill={colors.onPrimaryContainer} />
          )}
        </>
      )}
    </Svg>
  );
}
