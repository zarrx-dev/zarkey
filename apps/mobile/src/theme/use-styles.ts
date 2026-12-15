import { useMemo } from "react";
import { type Theme, useTheme } from "./theme-provider";

/**
 * Build a StyleSheet from the active theme. Pass a module-level factory so the
 * styles are rebuilt only when the theme changes.
 */
export function useStyles<T>(factory: (theme: Theme) => T): T {
  const { scheme, colors, radii, gap, shadows, touch } = useTheme();
  // biome-ignore lint/correctness/useExhaustiveDependencies: scheme changes with colors; the rest are constants
  return useMemo(
    () => factory({ scheme, colors, radii, gap, shadows, touch }),
    [factory, scheme],
  );
}
