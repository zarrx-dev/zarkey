import { GeneratorMode, syncStatus } from "@zarkey/native";
import { useFocusEffect, useRouter } from "expo-router";
import { useCallback, useState } from "react";
import { ScrollView, StyleSheet, View } from "react-native";
import { isAutofillEnabled } from "../../../modules/zarkey-keystore";
import { Group } from "../../components/group";
import { Screen } from "../../components/screen";
import { SettingRow } from "../../components/setting-row";
import { SwitchRow } from "../../components/switch-row";
import { TopBar } from "../../components/top-bar";
import { listBrowsers } from "../../lib/browsers";
import { appPaths } from "../../lib/paths";
import { recentEnabled, setRecentEnabled } from "../../lib/recent";
import {
  preferenceToTheme,
  themeToPreference,
  useSettings,
} from "../../lib/settings";
import { timeAgo } from "../../lib/time-ago";
import { gap, type ThemePreference } from "../../theme";
import { appCommit, appVersion } from "./app-info";
import { labelOf, lockSummary, vaultListOptions } from "./format";
import { IconsSheet, iconsSummary } from "./icons-sheet";
import { keysSummary, loadKeysInfo } from "./keys-data";
import { OptionSheet } from "./option-sheet";

const appearanceOptions: { value: ThemePreference; label: string }[] = [
  { value: "system", label: "System" },
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
];

export function SettingsScreen() {
  const router = useRouter();
  const { settings, update, hasRemote, refreshRemote } = useSettings();
  const [appearanceOpen, setAppearanceOpen] = useState(false);
  const [iconsOpen, setIconsOpen] = useState(false);
  const [vaultListOpen, setVaultListOpen] = useState(false);
  const [recent, setRecent] = useState(recentEnabled);
  const [keys, setKeys] = useState("This phone");
  const [synced, setSynced] = useState<string | null>(null);
  const [autofillOn, setAutofillOn] = useState(false);
  const [browserCount, setBrowserCount] = useState(0);
  const browsersCount =
    browserCount === 0
      ? "None"
      : `${browserCount} ${browserCount === 1 ? "browser" : "browsers"}`;

  useFocusEffect(
    useCallback(() => {
      refreshRemote();
      setBrowserCount(listBrowsers().length);
      setAutofillOn(isAutofillEnabled());
      setKeys(keysSummary(loadKeysInfo()));
      if (!hasRemote) {
        setSynced(null);
        return;
      }
      try {
        const last = syncStatus(appPaths.store).lastSync;
        setSynced(last === undefined ? null : timeAgo(Number(last)));
      } catch {
        setSynced(null);
      }
    }, [hasRemote, refreshRemote]),
  );

  const preference = themeToPreference(settings.theme);
  const generator = settings.generator;
  const generatorValue =
    generator.mode === GeneratorMode.Chars
      ? `${generator.chars.length} characters`
      : `${generator.words.count} words`;
  const storeValue = hasRemote
    ? synced
      ? `Remote, synced ${synced}`
      : "Remote"
    : "Local only, on this phone";

  return (
    <Screen bottom>
      <TopBar title="Settings" onBack={() => router.back()} />
      <ScrollView contentContainerStyle={styles.content}>
        <View style={styles.block}>
          <Group>
            <SettingRow
              icon="vault"
              title="Store"
              value={storeValue}
              onPress={() => router.push("/settings/store")}
            />
            <SettingRow
              icon="import"
              title="Import"
              onPress={() => router.push("/import")}
            />
            <SettingRow
              icon="laptop"
              title="Paired browsers"
              trail={browsersCount}
              onPress={() => router.push("/browsers")}
            />
            <SettingRow
              icon="key"
              title="Keys"
              value={keys}
              onPress={() => router.push("/settings/keys")}
            />
            <SettingRow
              icon="lock"
              title="Security"
              value={lockSummary(settings.lockAfter)}
              onPress={() => router.push("/settings/security")}
            />
            <SettingRow
              icon="user"
              title="Autofill"
              value={autofillOn ? "On" : "Off"}
              onPress={() => router.push("/settings/autofill")}
            />
            <SettingRow
              icon="dice"
              title="Password generator"
              value={generatorValue}
              onPress={() => router.push("/settings/generator")}
            />
            <SettingRow
              icon="sun"
              title="Appearance"
              value={
                appearanceOptions.find((o) => o.value === preference)?.label
              }
              onPress={() => setAppearanceOpen(true)}
            />
            <SettingRow
              icon="globe"
              title="Icons"
              value={iconsSummary(settings.appIcons, settings.siteIcons)}
              onPress={() => setIconsOpen(true)}
            />
            <SettingRow
              icon="vault"
              title="Vault list"
              value={labelOf(vaultListOptions, settings.vaultListStyle)}
              onPress={() => setVaultListOpen(true)}
            />
            <SwitchRow
              icon="history"
              title="Recently used"
              value={recent}
              onValueChange={(on) => {
                setRecentEnabled(on);
                setRecent(recentEnabled());
              }}
            />
            <SettingRow
              icon="info"
              title="About"
              value={["Version", appVersion(), appCommit()]
                .filter(Boolean)
                .join(" ")}
              onPress={() => router.push("/settings/about")}
            />
          </Group>
        </View>
      </ScrollView>
      <OptionSheet
        visible={appearanceOpen}
        title="Appearance"
        options={appearanceOptions}
        value={preference}
        onSelect={(value) => update({ theme: preferenceToTheme(value) })}
        onClose={() => setAppearanceOpen(false)}
      />
      <OptionSheet
        visible={vaultListOpen}
        title="Vault list"
        options={vaultListOptions}
        value={settings.vaultListStyle}
        onSelect={(value) => update({ vaultListStyle: value })}
        onClose={() => setVaultListOpen(false)}
      />
      <IconsSheet
        visible={iconsOpen}
        appIcons={settings.appIcons}
        siteIcons={settings.siteIcons}
        onChange={update}
        onClose={() => setIconsOpen(false)}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  content: { paddingBottom: gap.g5 },
  block: { paddingHorizontal: gap.g4 },
});
