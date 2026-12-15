/** Design tokens copied from design/system/tokens.css. Colours live here only. */

export type Colors = {
  surface: string;
  surfaceLow: string;
  surfaceContainer: string;
  surfaceHigh: string;
  onSurface: string;
  onSurfaceVariant: string;
  outline: string;
  outlineVariant: string;
  primary: string;
  onPrimary: string;
  primaryContainer: string;
  onPrimaryContainer: string;
  secondaryContainer: string;
  onSecondaryContainer: string;
  tertiaryContainer: string;
  onTertiaryContainer: string;
  error: string;
  onError: string;
  errorText: string;
  errorContainer: string;
  onErrorContainer: string;
  disabledBg: string;
  disabledFg: string;
  inverseSurface: string;
  inverseOnSurface: string;
  scrim: string;
  /** Accent for text buttons and links on the night surface. */
  glow: string;
  white: string;
  gold: string;
  /** Transparent, for ripples and hidden borders. */
  transparent: string;
  /** Press ripple over any surface. */
  ripple: string;
};

const night = "#0F2A2E";

export const lightColors: Colors = {
  surface: "#F5F7F7",
  surfaceLow: "#EEF3F3",
  surfaceContainer: "#E8EEEE",
  surfaceHigh: "#DFE8E8",
  onSurface: night,
  onSurfaceVariant: "#486165",
  outline: "#5F7A7D",
  outlineVariant: "#C9D6D7",
  primary: "#1F9A55",
  onPrimary: "#FFFFFF",
  primaryContainer: "#CDEBDA",
  onPrimaryContainer: "#0A3A20",
  secondaryContainer: "#D6E6E4",
  onSecondaryContainer: night,
  tertiaryContainer: "#D2E4EC",
  onTertiaryContainer: "#10303B",
  error: "#E5484D",
  onError: "#FFFFFF",
  errorText: "#B3262B",
  errorContainer: "#FBE1E2",
  onErrorContainer: "#5C0F12",
  disabledBg: "rgba(15, 42, 46, 0.12)",
  disabledFg: "rgba(15, 42, 46, 0.4)",
  inverseSurface: night,
  inverseOnSurface: "#E8F0F0",
  scrim: "rgba(10, 29, 32, 0.55)",
  glow: "#8FD6C4",
  white: "#FFFFFF",
  gold: "#E3B341",
  transparent: "rgba(0, 0, 0, 0)",
  ripple: "rgba(15, 42, 46, 0.12)",
};

export const darkColors: Colors = {
  surface: "#0E2326",
  surfaceLow: "#132D31",
  surfaceContainer: "#18363A",
  surfaceHigh: "#204247",
  onSurface: "#E4EFEF",
  onSurfaceVariant: "#A9C3C5",
  outline: "#7FA0A3",
  outlineVariant: "#2F5258",
  primary: "#3DB873",
  onPrimary: "#06281A",
  primaryContainer: "#1B4B35",
  onPrimaryContainer: "#CDEBDA",
  secondaryContainer: "#24464B",
  onSecondaryContainer: "#D6E6E4",
  tertiaryContainer: "#23475A",
  onTertiaryContainer: "#D2E4EC",
  error: "#E5484D",
  onError: "#FFFFFF",
  errorText: "#FF8A8E",
  errorContainer: "#4A2428",
  onErrorContainer: "#FFD9DA",
  disabledBg: "rgba(255, 255, 255, 0.1)",
  disabledFg: "rgba(255, 255, 255, 0.38)",
  inverseSurface: "#E4EFEF",
  inverseOnSurface: night,
  scrim: "rgba(0, 0, 0, 0.6)",
  glow: "#8FD6C4",
  white: "#FFFFFF",
  gold: "#E3B341",
  transparent: "rgba(0, 0, 0, 0)",
  ripple: "rgba(255, 255, 255, 0.12)",
};

/** Approval screens keep this look in both themes. */
export const nightColors: Colors = {
  ...darkColors,
  surface: night,
  surfaceLow: "#153A3F",
  surfaceContainer: "#1A4247",
  surfaceHigh: "#20505A",
  onSurface: "#FFFFFF",
  onSurfaceVariant: "#B9D3D4",
  outline: "#7FA0A3",
  outlineVariant: "#35626A",
  primary: "#1F9A55",
  onPrimary: "#FFFFFF",
  primaryContainer: "#17513A",
  secondaryContainer: "#24535A",
  onSecondaryContainer: "#E3F0EF",
  tertiaryContainer: "#1F4A5A",
  errorContainer: "#4A2428",
  inverseSurface: "#E8F0F0",
  inverseOnSurface: night,
};

export const radii = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 22,
  xxl: 28,
  pill: 999,
} as const;

export const gap = {
  g1: 4,
  g2: 8,
  g3: 12,
  g4: 16,
  g5: 24,
} as const;

/** Minimum touch target. */
export const touch = 48;

/** CSS box-shadow strings, as in the design tokens. */
export const shadows = {
  one: "0 1px 3px rgba(10, 29, 32, 0.2), 0 4px 10px rgba(10, 29, 32, 0.18)",
  sheet: "0 -2px 12px rgba(10, 29, 32, 0.2)",
  dialog: "0 10px 28px -8px rgba(10, 29, 32, 0.5)",
} as const;

/** Widest the content grows on tablets, matching the design's 560 px column. */
export const contentMaxWidth = 560;
