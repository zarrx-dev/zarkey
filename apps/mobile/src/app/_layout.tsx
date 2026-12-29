import {
  RobotoMono_400Regular,
  RobotoMono_500Medium,
  RobotoMono_600SemiBold,
} from "@expo-google-fonts/roboto-mono";
import { useFonts } from "expo-font";
import { SplashScreen, Stack } from "expo-router";
import { useEffect } from "react";
import { AppProviders } from "../lib/app-providers";
import { LaunchRequests } from "../lib/launch-requests";
import { NotificationLinks } from "../lib/notification-links";
import { useReduceMotion } from "../lib/reduce-motion";
import { fontFamilies, SystemBars, useTheme } from "../theme";

const splashFallbackMs = 8000;

void SplashScreen.preventAutoHideAsync();

function ThemedStack() {
  const { colors } = useTheme();
  const reduceMotion = useReduceMotion();
  return (
    <>
      <SystemBars />
      <LaunchRequests />
      <NotificationLinks />
      <Stack
        screenOptions={({ route }) => ({
          headerShown: false,
          contentStyle: { backgroundColor: colors.surface },
          // Folders use the default animation, as Settings does; none with
          // less motion on.
          ...(route.name === "vault/folder" &&
            reduceMotion && { animation: "none" }),
        })}
      />
    </>
  );
}

export default function RootLayout() {
  const [loaded, error] = useFonts({
    [fontFamilies.mono400]: RobotoMono_400Regular,
    [fontFamilies.mono500]: RobotoMono_500Medium,
    [fontFamilies.mono600]: RobotoMono_600SemiBold,
  });
  const ready = loaded || error !== null;

  // The route (setup or vault) is decided synchronously on first render, so
  // fonts are the only wait. Hide once they load or fail, and never later
  // than the fallback delay, so the splash cannot stay up forever.
  useEffect(() => {
    if (ready) {
      void SplashScreen.hideAsync();
      return;
    }
    const timer = setTimeout(() => {
      void SplashScreen.hideAsync();
    }, splashFallbackMs);
    return () => clearTimeout(timer);
  }, [ready]);

  if (!ready) return null;

  return (
    <AppProviders>
      <ThemedStack />
    </AppProviders>
  );
}
