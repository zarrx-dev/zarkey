import {
  createContext,
  type ReactNode,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import { Appearance, useColorScheme } from "react-native";
import {
  type Colors,
  darkColors,
  gap,
  lightColors,
  radii,
  shadows,
  touch,
} from "./tokens";

export type ThemePreference = "system" | "light" | "dark";
export type ThemeScheme = "light" | "dark";

export type Theme = {
  scheme: ThemeScheme;
  colors: Colors;
  radii: typeof radii;
  gap: typeof gap;
  shadows: typeof shadows;
  touch: number;
};

type ThemeContextValue = Theme & {
  preference: ThemePreference;
  setPreference: (preference: ThemePreference) => void;
};

const ThemeContext = createContext<ThemeContextValue | null>(null);

type ThemeProviderProps = {
  children: ReactNode;
  initialPreference?: ThemePreference;
};

export function ThemeProvider({
  children,
  initialPreference = "system",
}: ThemeProviderProps) {
  const system = useColorScheme();
  const [preference, setPreference] =
    useState<ThemePreference>(initialPreference);

  // Keep native pieces (dialogs, keyboard, system bars) on the chosen scheme.
  useEffect(() => {
    Appearance.setColorScheme(
      preference === "system" ? "unspecified" : preference,
    );
  }, [preference]);

  const scheme: ThemeScheme =
    preference === "system"
      ? system === "dark"
        ? "dark"
        : "light"
      : preference;

  const value = useMemo<ThemeContextValue>(
    () => ({
      scheme,
      colors: scheme === "dark" ? darkColors : lightColors,
      radii,
      gap,
      shadows,
      touch,
      preference,
      setPreference,
    }),
    [scheme, preference],
  );

  return (
    <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>
  );
}

export function useTheme(): ThemeContextValue {
  const value = useContext(ThemeContext);
  if (!value) throw new Error("useTheme needs a ThemeProvider above it");
  return value;
}
