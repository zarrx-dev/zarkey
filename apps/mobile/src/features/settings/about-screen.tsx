import { useRouter } from "expo-router";
import { Linking, StyleSheet, Text, View } from "react-native";
import { AppLogo } from "../../components/app-logo";
import { Group } from "../../components/group";
import { SettingRow } from "../../components/setting-row";
import { sans, type Theme, useStyles } from "../../theme";
import { appCommit, appVersion } from "./app-info";
import { Body, PageFrame } from "./page-frame";

const WEBSITE_URL = "https://zarkey.zarrx.com";
const PRIVACY_URL = "https://zarkey.zarrx.com/privacy";
const SOURCE_URL = "https://github.com/zarrx-dev/zarkey";

export function AboutScreen() {
  const router = useRouter();
  const styles = useStyles(makeStyles);
  return (
    <PageFrame title="About" centered>
      <Body>
        <View style={styles.center}>
          <AppLogo size={88} />
          <Text accessibilityRole="header" style={styles.name}>
            Zarkey
          </Text>
        </View>
        <Group>
          <SettingRow
            icon="info"
            title="Version"
            value={[appVersion(), appCommit()].filter(Boolean).join(" ")}
            noChevron
          />
          <SettingRow
            icon="vault"
            title="Store format"
            value="pass compatible"
            noChevron
          />
          <SettingRow
            icon="note"
            title="Open-source licences"
            onPress={() => router.push("/settings/licences")}
          />
        </Group>
        <Group>
          <SettingRow
            icon="globe"
            title="Website"
            value="zarkey.zarrx.com"
            onPress={() => void Linking.openURL(WEBSITE_URL)}
          />
          <SettingRow
            icon="shield"
            title="Privacy policy"
            onPress={() => void Linking.openURL(PRIVACY_URL)}
          />
          <SettingRow
            icon="code"
            title="Source code"
            value="GitHub"
            onPress={() => void Linking.openURL(SOURCE_URL)}
          />
        </Group>
      </Body>
    </PageFrame>
  );
}

const makeStyles = ({ colors }: Theme) =>
  StyleSheet.create({
    center: { alignItems: "center", gap: 18, paddingVertical: 24 },
    name: {
      ...sans(44, { weight: 600, axis: "headline", tracking: -0.015 }),
      color: colors.onSurface,
    },
  });
