import type { TextStyle } from "react-native";
import { fontInstances } from "./font-instances";

/**
 * Roboto Flex ships as static instances, one file per weight, width and optical
 * size (see scripts/fonts). Variation settings are never used at runtime: Android
 * builds a new Typeface for each text run when they are.
 */
export const fontFamilies = {
  mono400: "RobotoMono_400Regular",
  mono500: "RobotoMono_500Medium",
  mono600: "RobotoMono_600SemiBold",
} as const;

type Mutable<T> = { -readonly [K in keyof T]: T[K] };

type Axis = "body" | "label" | "title" | "headline" | "display" | "code";

/** Width and optical size per role, from the --zk-fvs-* tokens. A null optical size follows the font size. */
const axes: Record<Axis, { wdth: number; opsz: number | null }> = {
  body: { wdth: 100, opsz: null },
  label: { wdth: 108, opsz: null },
  title: { wdth: 110, opsz: 28 },
  headline: { wdth: 118, opsz: 60 },
  display: { wdth: 120, opsz: 96 },
  code: { wdth: 110, opsz: null },
};

type SansOptions = {
  weight?: number;
  axis?: Axis;
  /** Letter spacing in em, as written in the design CSS. */
  tracking?: number;
  /** Line height as a multiple of the font size. */
  leading?: number;
};

const instanceName = (wght: number, wdth: number, opsz: number) =>
  `RobotoFlex-w${wght}-d${wdth}-o${opsz}`;

const instanceNames = new Set(
  fontInstances.map(([wght, wdth, opsz]) => instanceName(wght, wdth, opsz)),
);

/** Closest generated instance, for a combination that has no file. */
function nearestInstance(wght: number, wdth: number, opsz: number): string {
  let best = fontInstances[0];
  let bestDistance = Number.POSITIVE_INFINITY;
  for (const instance of fontInstances) {
    const distance =
      Math.abs(instance[0] - wght) +
      Math.abs(instance[1] - wdth) +
      Math.abs(instance[2] - opsz);
    if (distance < bestDistance) {
      best = instance;
      bestDistance = distance;
    }
  }
  return instanceName(best[0], best[1], best[2]);
}

/** Font family of the static Roboto Flex instance for a size and role. */
export function sansFamily(
  size: number,
  options: Pick<SansOptions, "weight" | "axis"> = {},
): string {
  const { weight = 400, axis = "body" } = options;
  const { wdth, opsz } = axes[axis];
  const rounded = Math.min(144, Math.max(8, Math.round(opsz ?? size)));
  const name = instanceName(weight, wdth, rounded);
  if (instanceNames.has(name)) return name;
  if (__DEV__) {
    console.warn(
      `No Roboto Flex instance for ${name}; run scripts/fonts/make-roboto-flex-instances.py`,
    );
  }
  return nearestInstance(weight, wdth, rounded);
}

/** Roboto Flex text style. The weight is baked into the file, so no fontWeight is set. */
export function sans(size: number, options: SansOptions = {}): TextStyle {
  const { tracking, leading } = options;
  const style: Mutable<TextStyle> = {
    fontFamily: sansFamily(size, options),
    fontSize: size,
  };
  if (tracking !== undefined) style.letterSpacing = tracking * size;
  if (leading !== undefined) style.lineHeight = leading * size;
  return style;
}

type MonoOptions = {
  weight?: 400 | 500 | 600;
  tracking?: number;
  leading?: number;
};

/** Roboto Mono text style. */
export function mono(size: number, options: MonoOptions = {}): TextStyle {
  const { weight = 400, tracking, leading } = options;
  const style: Mutable<TextStyle> = {
    fontFamily:
      weight === 600
        ? fontFamilies.mono600
        : weight === 500
          ? fontFamilies.mono500
          : fontFamilies.mono400,
    fontSize: size,
  };
  if (tracking !== undefined) style.letterSpacing = tracking * size;
  if (leading !== undefined) style.lineHeight = leading * size;
  return style;
}

/** Named styles for the roles that repeat across screens. */
export const textStyles = {
  body: sans(16, { leading: 1.3 }),
  rowTitle: sans(16, { weight: 500, leading: 1.25 }),
  rowSub: sans(13.5, { leading: 1.25 }),
  label: sans(15.5, { weight: 600, axis: "label" }),
  caption: sans(12.5, { weight: 500, leading: 1.2 }),
  sheetTitle: sans(22, { weight: 600, axis: "title", leading: 1.2 }),
  dialogTitle: sans(24, { weight: 600, axis: "title", leading: 1.2 }),
  topBarTitle: sans(18, { weight: 600, axis: "label" }),
  code: mono(16, { weight: 400, tracking: 0.02 }),
} as const;
