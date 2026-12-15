import { useRouter } from "expo-router";
import { StyleSheet, Text, View } from "react-native";
import { Group } from "../../components/group";
import { SettingRow } from "../../components/setting-row";
import { SiteTile } from "../../components/site-tile";
import { sans, type Theme, useStyles } from "../../theme";
import { appBuild, appCommit, appVersion } from "./app-info";
import { Body, PageFrame } from "./page-frame";

export const licences: {
  name: string;
  licence: string;
  icon: "key" | "sync" | "phone" | "note";
}[] = [
  { name: "rPGP", licence: "MIT or Apache-2.0", icon: "key" },
  { name: "libgit2", licence: "GPL-2.0 with linking exception", icon: "sync" },
  { name: "Expo", licence: "MIT", icon: "phone" },
  { name: "React Native", licence: "MIT", icon: "phone" },
  { name: "Roboto Flex", licence: "SIL Open Font Licence 1.1", icon: "note" },
  { name: "Roboto Mono", licence: "Apache-2.0", icon: "note" },
];

export function AboutScreen() {
  const router = useRouter();
  const styles = useStyles(makeStyles);
  const build = appBuild();
  return (
    <PageFrame title="About" centered>
      <Body>
        <View style={styles.center}>
          <SiteTile size="xl" kind="vault" />
          <Text accessibilityRole="header" style={styles.name}>
            Zarkey
          </Text>
        </View>
        <Group>
          <SettingRow
            icon="info"
            title="Version"
            value={[appVersion(), build && `(${build})`, appCommit()]
              .filter(Boolean)
              .join(" ")}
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
        <Text style={styles.footer}>
          Designed &amp; developed by Zarrx Technologies
        </Text>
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
    footer: {
      ...sans(14),
      color: colors.onSurfaceVariant,
      textAlign: "center",
      paddingTop: 24,
      paddingBottom: 12,
    },
  });
