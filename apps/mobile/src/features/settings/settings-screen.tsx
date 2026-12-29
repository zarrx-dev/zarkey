import { GeneratorMode, syncStatus } from "@zarkey/native";
import { useFocusEffect, useRouter } from "expo-router";
import { useCallback, useState } from "react";
import { ScrollView, StyleSheet, View } from "react-native";
import { isAutofillEnabled } from "../../../modules/zarkey-keystore";
import { Group } from "../../components/group";
import { Screen } from "../../components/screen";
import { SectionLabel } from "../../components/section-label";
import { SettingRow } from "../../components/setting-row";
import { TopBar } from "../../components/top-bar";
import { listBrowsers } from "../../lib/browsers";
import { appPaths } from "../../lib/paths";
import { themeToPreference, useSettings } from "../../lib/settings";
import { timeAgo } from "../../lib/time-ago";
import { gap } from "../../theme";
import { appCommit, appVersion } from "./app-info";
import { labelOf, lockSummary, themeOptions } from "./format";
import { keysSummary, loadKeysInfo } from "./keys-data";

export function SettingsScreen() {
  const router = useRouter();
  const { settings, hasRemote, refreshRemote } = useSettings();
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

  const theme = labelOf(themeOptions, themeToPreference(settings.theme));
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
        <SectionLabel text="Vault" />
        <View style={styles.block}>
          <Group>
            <SettingRow
              icon="vault"
              title="Store"
              value={storeValue}
              onPress={() => router.push("/settings/store")}
            />
            <SettingRow
              icon="key"
              title="Keys"
              value={keys}
              onPress={() => router.push("/settings/keys")}
            />
            <SettingRow
              icon="import"
              title="Import"
              onPress={() => router.push("/import")}
            />
          </Group>
        </View>
        <SectionLabel text="Passwords" />
        <View style={styles.block}>
          <Group>
            <SettingRow
              icon="user"
              title="Autofill"
              value={autofillOn ? "On" : "Off"}
              onPress={() => router.push("/settings/autofill")}
            />
            <SettingRow
              icon="laptop"
              title="Paired browsers"
              trail={browsersCount}
              onPress={() => router.push("/browsers")}
            />
            <SettingRow
              icon="dice"
              title="Password generator"
              value={generatorValue}
              onPress={() => router.push("/settings/generator")}
            />
          </Group>
        </View>
        <SectionLabel text="App" />
        <View style={styles.block}>
          <Group>
            <SettingRow
              icon="lock"
              title="Security"
              value={lockSummary(settings.lockAfter)}
              onPress={() => router.push("/settings/security")}
            />
            <SettingRow
              icon="sun"
              title="Appearance"
              value={`${theme} theme`}
              onPress={() => router.push("/settings/appearance")}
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
    </Screen>
  );
}

const styles = StyleSheet.create({
  content: { paddingBottom: gap.g5 },
  block: { paddingHorizontal: gap.g4 },
});
