import {
  Theme as CoreTheme,
  defaultSettings,
  loadSettings,
  type Settings,
  saveSettings,
} from "@zarkey/native";
import { Directory, File } from "expo-file-system";
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { AppState } from "react-native";
import { isDevVariant } from "../features/settings/app-info";
import { type ThemePreference, ThemeProvider, useTheme } from "../theme";
import { appPaths } from "./paths";

export type SyncMode = "open" | "interval" | "manual";

/** The stored lock_after values: free text in the core, these four from the app. */
export const lockAfterValues = ["0", "1m", "5m", "15m"] as const;

const saveDelayMs = 250;

function fileOf(path: string): File {
  return new File(`file://${path}`);
}

/** Defaults of the core; the dev variant starts with screenshots allowed so every screen can be captured. */
function startingSettings(): Settings {
  const settings = defaultSettings();
  return isDevVariant() ? { ...settings, blockScreenshots: false } : settings;
}

function readSettings(): Settings {
  try {
    if (isDevVariant() && !fileOf(appPaths.settings).exists) {
      return startingSettings();
    }
    return loadSettings(appPaths.settings);
  } catch {
    return startingSettings();
  }
}

/** Auto-sync has three choices in the design but a single flag in the core; the interval choice is kept beside it. */
const syncModePath = `${appPaths.filesDir}/sync-mode.txt`;

function readSyncMode(settings: Settings): SyncMode {
  if (!settings.autoSync) return "manual";
  try {
    const file = fileOf(syncModePath);
    return file.exists && file.textSync().trim() === "interval"
      ? "interval"
      : "open";
  } catch {
    return "open";
  }
}

function writeSyncMode(mode: SyncMode): void {
  try {
    const file = fileOf(syncModePath);
    file.create({ intermediates: true, overwrite: true });
    file.writeSync(mode);
  } catch {
    // The flag in the settings file still holds on or off.
  }
}

export function themeToPreference(theme: CoreTheme): ThemePreference {
  switch (theme) {
    case CoreTheme.Light:
      return "light";
    case CoreTheme.Dark:
      return "dark";
    default:
      return "system";
  }
}

export function preferenceToTheme(preference: ThemePreference): CoreTheme {
  switch (preference) {
    case "light":
      return CoreTheme.Light;
    case "dark":
      return CoreTheme.Dark;
    default:
      return CoreTheme.System;
  }
}

type SettingsContextValue = {
  settings: Settings;
  /** Merge a change, apply it at once and save it shortly after. */
  update: (patch: Partial<Settings>) => void;
  syncMode: SyncMode;
  setSyncMode: (mode: SyncMode) => void;
  /** True when a remote is configured for the store. */
  hasRemote: boolean;
  /** Read the remote file again, after the store was set up or removed. */
  refreshRemote: () => void;
};

const SettingsContext = createContext<SettingsContextValue | null>(null);

function remoteExists(): boolean {
  try {
    return fileOf(appPaths.remote).exists;
  } catch {
    return false;
  }
}

type SettingsProviderProps = { children: ReactNode };

export function SettingsProvider({ children }: SettingsProviderProps) {
  const [settings, setSettings] = useState<Settings>(readSettings);
  const [syncMode, setSyncModeState] = useState<SyncMode>(() =>
    readSyncMode(settings),
  );
  const [hasRemote, setHasRemote] = useState<boolean>(remoteExists);
  const latest = useRef(settings);
  const dirty = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const flush = useCallback(() => {
    if (timer.current) {
      clearTimeout(timer.current);
      timer.current = null;
    }
    if (!dirty.current) return;
    dirty.current = false;
    try {
      saveSettings(appPaths.settings, latest.current);
    } catch {
      dirty.current = true;
    }
  }, []);

  useEffect(() => {
    const subscription = AppState.addEventListener("change", (state) => {
      if (state !== "active") flush();
    });
    return () => {
      subscription.remove();
      flush();
    };
  }, [flush]);

  const update = useCallback(
    (patch: Partial<Settings>) => {
      latest.current = { ...latest.current, ...patch };
      setSettings(latest.current);
      dirty.current = true;
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(flush, saveDelayMs);
    },
    [flush],
  );

  const setSyncMode = useCallback(
    (mode: SyncMode) => {
      setSyncModeState(mode);
      writeSyncMode(mode);
      update({ autoSync: mode !== "manual" });
    },
    [update],
  );

  const refreshRemote = useCallback(() => setHasRemote(remoteExists()), []);

  const value = useMemo<SettingsContextValue>(
    () => ({
      settings,
      update,
      syncMode,
      setSyncMode,
      hasRemote,
      refreshRemote,
    }),
    [settings, update, syncMode, setSyncMode, hasRemote, refreshRemote],
  );

  return (
    <SettingsContext.Provider value={value}>
      {children}
    </SettingsContext.Provider>
  );
}

export function useSettings(): SettingsContextValue {
  const value = useContext(SettingsContext);
  if (!value) throw new Error("useSettings needs a SettingsProvider above it");
  return value;
}

/** Keeps the theme on the saved preference, so a change in Appearance applies at once. */
function ThemeBridge() {
  const { settings } = useSettings();
  const { setPreference } = useTheme();
  const preference = themeToPreference(settings.theme);
  useEffect(() => {
    setPreference(preference);
  }, [preference, setPreference]);
  return null;
}

/** ThemeProvider that starts on the saved preference and follows it. Goes inside SettingsProvider. */
export function SettingsThemeProvider({ children }: SettingsProviderProps) {
  const { settings } = useSettings();
  return (
    <ThemeProvider initialPreference={themeToPreference(settings.theme)}>
      <ThemeBridge />
      {children}
    </ThemeProvider>
  );
}

/** Deletes a file or folder if it is there. */
export function removePath(path: string): void {
  try {
    const directory = new Directory(`file://${path}`);
    if (directory.exists) {
      directory.delete();
      return;
    }
  } catch {
    // Not a folder; try it as a file.
  }
  const file = fileOf(path);
  if (file.exists) file.delete();
}
