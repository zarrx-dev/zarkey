import { StyleSheet, View } from "react-native";
import Svg, { Circle, Text as SvgText } from "react-native-svg";
import { sansFamily, useTheme } from "../theme";

type OtpRingProps = {
  seconds: number;
  total?: number;
};

const radius = 18;
const circumference = 113.1;

/** Countdown ring around the seconds left of a one-time code. */
export function OtpRing({ seconds, total = 30 }: OtpRingProps) {
  const { colors } = useTheme();
  return (
    <View
      style={styles.wrap}
      accessible
      accessibilityLabel={`${seconds} seconds left`}
    >
      <Svg width={44} height={44} viewBox="0 0 44 44">
        <Circle
          cx={22}
          cy={22}
          r={radius}
          fill="none"
          stroke={colors.outlineVariant}
          strokeWidth={4}
        />
        <Circle
          cx={22}
          cy={22}
          r={radius}
          fill="none"
          stroke={colors.primary}
          strokeWidth={4}
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={circumference * (1 - seconds / total)}
          rotation={-90}
          origin="22, 22"
        />
        <SvgText
          x={22}
          y={26.5}
          textAnchor="middle"
          fontSize={12.5}
          fontFamily={sansFamily(12.5, { weight: 600 })}
          fill={colors.onSurface}
        >
          {seconds}
        </SvgText>
      </Svg>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { width: 44, height: 44, marginRight: 6 },
});
