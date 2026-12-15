import type { ReactNode } from "react";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { SessionProvider } from "./session";
import { SettingsProvider, SettingsThemeProvider } from "./settings";
import { VaultProvider } from "./vault";

/**
 * Settings, theme, session and vault around a root component. Every root component of the app
 * (the main one and the autofill one) gets its own set, so each has its own unlock state.
 */
export function AppProviders({ children }: { children: ReactNode }) {
  return (
    <SafeAreaProvider>
      <SettingsProvider>
        <SettingsThemeProvider>
          <SessionProvider>
            <VaultProvider>{children}</VaultProvider>
          </SessionProvider>
        </SettingsThemeProvider>
      </SettingsProvider>
    </SafeAreaProvider>
  );
}
