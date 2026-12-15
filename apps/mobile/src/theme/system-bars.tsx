import { NavigationBar } from "expo-navigation-bar";
import { StatusBar } from "expo-status-bar";
import * as SystemUI from "expo-system-ui";
import { useEffect } from "react";
import { useTheme } from "./theme-provider";

/** Status bar, navigation bar buttons and window background follow the theme. */
export function SystemBars() {
  const { scheme, colors } = useTheme();

  useEffect(() => {
    void SystemUI.setBackgroundColorAsync(colors.surface);
  }, [colors.surface]);

  return (
    <>
      <StatusBar style={scheme === "dark" ? "light" : "dark"} />
      <NavigationBar style={scheme} />
    </>
  );
}
