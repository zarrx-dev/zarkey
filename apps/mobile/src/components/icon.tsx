import type { ReactNode } from "react";
import Svg, { Circle, G, Path, Rect } from "react-native-svg";
import { useTheme } from "../theme";

/** Icon paths, drawn on a 24-unit grid. */
const glyphs = {
  search: (
    <>
      <Circle cx="11" cy="11" r="6.5" />
      <Path d="m20 20-4.2-4.2" />
    </>
  ),
  plus: <Path d="M12 5v14M5 12h14" />,
  laptop: (
    <>
      <Rect x="4" y="5" width="16" height="11" rx="1.5" />
      <Path d="M2.5 19h19" />
    </>
  ),
  wifi: (
    <>
      <Path d="M3 9.5a13.5 13.5 0 0 1 18 0M6 13a9 9 0 0 1 12 0M9 16.5a4.5 4.5 0 0 1 6 0" />
      <Circle cx="12" cy="19.5" r=".6" />
    </>
  ),
  card: (
    <>
      <Rect x="3" y="6" width="18" height="12" rx="2" />
      <Path d="M3 10.5h18M6.5 15h3" />
    </>
  ),
  note: (
    <>
      <Path d="M6 3.5h9l4 4v13H6z" />
      <Path d="M14.5 3.5V8H19M9.5 13h6M9.5 16.5h4" />
    </>
  ),
  key: (
    <>
      <Circle cx="8" cy="15" r="3.5" />
      <Path d="m10.5 12.5 8-8M15.5 7.5 18 10M13 10l2 2" />
    </>
  ),
  copy: (
    <>
      <Rect x="8.5" y="8.5" width="11" height="11" rx="2" />
      <Path d="M15.5 8.5v-2a2 2 0 0 0-2-2h-7a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h2" />
    </>
  ),
  eye: (
    <>
      <Path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z" />
      <Circle cx="12" cy="12" r="2.8" />
    </>
  ),
  "eye-off": (
    <Path d="M3 3l18 18M10.6 5.6a9 9 0 0 1 1.4-.1c6 0 9.5 6.5 9.5 6.5a16 16 0 0 1-3.2 3.9M6.6 7.4A16 16 0 0 0 2.5 12S6 18.5 12 18.5c1.4 0 2.7-.3 3.8-.8M9.9 9.9a2.8 2.8 0 0 0 4.2 3.7" />
  ),
  back: <Path d="m15 6-6 6 6 6" />,
  clock: (
    <>
      <Circle cx="12" cy="12" r="8.5" />
      <Path d="M12 7.5V12l3 2" />
    </>
  ),
  shield: (
    <>
      <Path d="M12 3 5 6v5.5c0 4.5 3 7.8 7 9.5 4-1.7 7-5 7-9.5V6z" />
      <Path d="m9 12 2.2 2.2L15 10" />
    </>
  ),
  link: (
    <Path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1" />
  ),
  sync: (
    <Path d="M20 11a8 8 0 0 0-14-4L4 9M4 4v5h5M4 13a8 8 0 0 0 14 4l2-2M20 20v-5h-5" />
  ),
  edit: <Path d="M4 20h4L19 9l-4-4L4 16zM13.5 6.5l4 4" />,
  trash: <Path d="M4 7h16M9 7V4.5h6V7M6.5 7l1 13h9l1-13M10 11v6M14 11v6" />,
  history: <Path d="M4 12a8 8 0 1 0 2.5-5.8L4 8.5M4 4v4.5h4.5M12 8v4.5l3 2" />,
  settings: (
    <>
      <Path d="M4 7h9M17 7h3M4 17h3M11 17h9" />
      <Circle cx="15" cy="7" r="2" />
      <Circle cx="9" cy="17" r="2" />
    </>
  ),
  gear: (
    <>
      <Path d="M12.2 2h-.4a2 2 0 0 0-2 2v.2a2 2 0 0 1-1 1.7l-.4.3a2 2 0 0 1-2 0l-.2-.1a2 2 0 0 0-2.7.7l-.2.4a2 2 0 0 0 .7 2.7l.2.1a2 2 0 0 1 1 1.7v.5a2 2 0 0 1-1 1.7l-.2.1a2 2 0 0 0-.7 2.7l.2.4a2 2 0 0 0 2.7.7l.2-.1a2 2 0 0 1 2 0l.4.3a2 2 0 0 1 1 1.7v.2a2 2 0 0 0 2 2h.4a2 2 0 0 0 2-2v-.2a2 2 0 0 1 1-1.7l.4-.3a2 2 0 0 1 2 0l.2.1a2 2 0 0 0 2.7-.7l.2-.4a2 2 0 0 0-.7-2.7l-.2-.1a2 2 0 0 1-1-1.7v-.5a2 2 0 0 1 1-1.7l.2-.1a2 2 0 0 0 .7-2.7l-.2-.4a2 2 0 0 0-2.7-.7l-.2.1a2 2 0 0 1-2 0l-.4-.3a2 2 0 0 1-1-1.7V4a2 2 0 0 0-2-2z" />
      <Circle cx="12" cy="12" r="3" />
    </>
  ),
  lock: (
    <>
      <Rect x="5" y="10.5" width="14" height="10" rx="2" />
      <Path d="M8 10.5V8a4 4 0 0 1 8 0v2.5" />
    </>
  ),
  finger: (
    <>
      <Path d="M12 11v3c0 2.2.5 4.2 1.6 6" />
      <Path d="M8.5 20.5c-.8-1.8-1-3.6-1-5.5v-4a4.5 4.5 0 0 1 9 0v3.5" />
      <Path d="M4.5 17.5c-.3-1.2-.5-2.6-.5-4v-2.5a8 8 0 0 1 16 0v2" />
      <Path d="M20 16.5c0 1.2 0 2.3-.4 3.5M16.5 18.5c.2.8.5 1.5.9 2.2" />
    </>
  ),
  user: (
    <>
      <Circle cx="12" cy="8.5" r="3.8" />
      <Path d="M4.5 20c.8-3.6 3.8-5.5 7.5-5.5s6.7 1.9 7.5 5.5" />
    </>
  ),
  globe: (
    <>
      <Circle cx="12" cy="12" r="8.5" />
      <Path d="M3.5 12h17M12 3.5c2.6 2.4 3.8 5.2 3.8 8.5s-1.2 6.1-3.8 8.5c-2.6-2.4-3.8-5.2-3.8-8.5S9.4 5.9 12 3.5z" />
    </>
  ),
  code: <Path d="m8 8-4 4 4 4M16 8l4 4-4 4M13.5 6l-3 12" />,
  vault: (
    <>
      <Rect x="4" y="5" width="16" height="14" rx="2.5" />
      <Circle cx="12" cy="12" r="3" />
      <Path d="M12 9v-1.5M12 16.5V15" />
    </>
  ),
  check: <Path d="m5 12.5 4.5 4.5L19 7.5" />,
  close: <Path d="M6 6l12 12M18 6 6 18" />,
  alert: (
    <>
      <Circle cx="12" cy="12" r="8.5" />
      <Path d="M12 7.5v5.5M12 16.2v.1" />
    </>
  ),
  download: <Path d="M12 4v11M7.5 10.5 12 15l4.5-4.5M5 19.5h14" />,
  camera: (
    <>
      <Path d="M4 8h3.5l1.5-2.5h6L16.5 8H20v11H4z" />
      <Circle cx="12" cy="13" r="3.5" />
    </>
  ),
  phone: (
    <>
      <Rect x="7" y="3" width="10" height="18" rx="2.5" />
      <Path d="M11 18h2" />
    </>
  ),
  tablet: (
    <>
      <Rect x="4.5" y="3" width="15" height="18" rx="2.5" />
      <Path d="M11 18h2" />
    </>
  ),
  desktop: (
    <>
      <Rect x="3" y="4" width="18" height="12" rx="1.5" />
      <Path d="M9 20h6M12 16v4" />
    </>
  ),
  width: <Path d="M4 12h16M7 9l-3 3 3 3M17 9l3 3-3 3" />,
  sun: (
    <>
      <Circle cx="12" cy="12" r="4" />
      <Path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6 7 7M17 17l1.4 1.4M5.6 18.4 7 17M17 7l1.4-1.4" />
    </>
  ),
  moon: <Path d="M20 14.5A8 8 0 0 1 9.5 4 8 8 0 1 0 20 14.5z" />,
  chevron: <Path d="m9 6 6 6-6 6" />,
  share: (
    <>
      <Circle cx="6" cy="12" r="2.3" />
      <Circle cx="17.5" cy="6" r="2.3" />
      <Circle cx="17.5" cy="18" r="2.3" />
      <Path d="m8 11 7.5-4M8 13l7.5 4" />
    </>
  ),
  usb: (
    <>
      <Rect x="8" y="3" width="8" height="5" rx="1" />
      <Path d="M12 8v12M12 14l-4-2.5V9M12 17l4-2.5V12" />
    </>
  ),
  dice: (
    <>
      <Rect x="4" y="4" width="16" height="16" rx="3.5" />
      <Circle cx="9" cy="9" r="1" />
      <Circle cx="15" cy="15" r="1" />
      <Circle cx="12" cy="12" r="1" />
    </>
  ),
  info: (
    <>
      <Circle cx="12" cy="12" r="8.5" />
      <Path d="M12 11v5.5M12 7.8v.1" />
    </>
  ),
  folder: (
    <Path d="M3.5 7.5a2 2 0 0 1 2-2h4l2 2h7a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z" />
  ),
  "folder-plus": (
    <>
      <Path d="M3.5 7.5a2 2 0 0 1 2-2h4l2 2h7a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z" />
      <Path d="M12 10.5v5M9.5 13h5" />
    </>
  ),
  "check-all": <Path d="m2.5 12.5 4.5 4.5L16 7.5M12.5 16l1 1L22 7.5" />,
  qr: (
    <>
      <Rect x="4" y="4" width="6" height="6" rx="1" />
      <Rect x="14" y="4" width="6" height="6" rx="1" />
      <Rect x="4" y="14" width="6" height="6" rx="1" />
      <Path d="M14 14h2.5v2.5M20 14v.01M14 20h.01M17 17.5V20h3" />
    </>
  ),
  import: (
    <Path d="M4 12h10M10.5 8.5 14 12l-3.5 3.5M14 5h4a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2h-4" />
  ),
  backspace: (
    <>
      <Path d="M9 6h10v12H9l-5-6z" />
      <Path d="m12 9.5 4 5m0-5-4 5" />
    </>
  ),
} satisfies Record<string, ReactNode>;

export type IconName = keyof typeof glyphs;

type IconProps = {
  name: IconName;
  size?: number;
  /** Stroke colour. Defaults to the text colour. */
  color?: string;
  strokeWidth?: number;
};

export function Icon({ name, size = 24, color, strokeWidth = 1.7 }: IconProps) {
  const { colors } = useTheme();
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" accessible={false}>
      <G
        stroke={color ?? colors.onSurface}
        fill="none"
        strokeWidth={strokeWidth}
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        {glyphs[name]}
      </G>
    </Svg>
  );
}
