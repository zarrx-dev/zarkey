import Svg, { Circle, G, Rect } from "react-native-svg";

// Same shapes and colours as the site's Logo.astro. They do not change with the theme.
const NIGHT = "#0F2A2E";
const TEAL_GREY = "#5F7A7D";
const GREEN = "#3DB873";
const CLOUD = "#F5F7F7";

/** The Zarkey logo, still. Decorative: the name is written next to it. */
export function AppLogo({ size }: { size: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 108 108" accessible={false}>
      <Rect width={108} height={108} rx={26} fill={NIGHT} />
      <G transform="translate(54 54) scale(1.25) translate(-54 -54)">
        <Circle
          cx={54}
          cy={54}
          r={28}
          fill="none"
          stroke={TEAL_GREY}
          strokeWidth={7}
        />
        <Circle
          cx={54}
          cy={54}
          r={28}
          fill="none"
          stroke={GREEN}
          strokeWidth={7}
          strokeLinecap="round"
          strokeDasharray="123 176"
          transform="rotate(-90 54 54)"
        />
        <Circle
          cx={41}
          cy={54}
          r={5}
          fill="none"
          stroke={CLOUD}
          strokeWidth={3}
        />
        <Circle cx={54} cy={54} r={6.5} fill={GREEN} />
        <Circle
          cx={67}
          cy={54}
          r={5}
          fill="none"
          stroke={CLOUD}
          strokeWidth={3}
        />
      </G>
    </Svg>
  );
}
