import { useFocusEffect, useRouter } from "expo-router";
import { useCallback, useState } from "react";
import { ScrollView, StyleSheet, View } from "react-native";
import { Button } from "../../components/button";
import { EmptyState } from "../../components/empty-state";
import { Group } from "../../components/group";
import { IconButton } from "../../components/icon-button";
import { Screen } from "../../components/screen";
import { SectionLabel } from "../../components/section-label";
import { SettingRow } from "../../components/setting-row";
import { TopBar } from "../../components/top-bar";
import { listBrowserHistory } from "../../lib/browser-history";
import {
  listBrowsers,
  type PairedBrowser,
  sweepEndedBrowsers,
} from "../../lib/browsers";
import { lastUsedLine } from "../../lib/last-used-time";
import { timeLeftLabel } from "../../lib/pairing-time";
import { gap } from "../../theme";

export function BrowsersScreen() {
  const router = useRouter();
  const [browsers, setBrowsers] = useState<PairedBrowser[]>([]);

  const [hasHistory, setHasHistory] = useState(false);

  useFocusEffect(
    useCallback(() => {
      sweepEndedBrowsers();
      setBrowsers(listBrowsers());
      setHasHistory(listBrowserHistory().length > 0);
    }, []),
  );

  const pair = () => router.push("/browsers/pair");

  const historyButton = hasHistory ? (
    <IconButton
      icon="history"
      label="History"
      onPress={() => router.push("/browsers/history")}
    />
  ) : null;

  if (browsers.length === 0) {
    return (
      <Screen bottom>
        <TopBar title="Browsers" onBack={() => router.back()}>
          {historyButton}
        </TopBar>
        <EmptyState title="No browsers paired" kind="laptop">
          <Button
            variant="filled"
            icon="plus"
            label="Pair a browser"
            large
            full
            onPress={pair}
          />
        </EmptyState>
      </Screen>
    );
  }

  return (
    <Screen bottom>
      <TopBar title="Browsers" onBack={() => router.back()}>
        {historyButton}
      </TopBar>
      <ScrollView contentContainerStyle={styles.content}>
        <SectionLabel text="Paired browsers" />
        <View style={styles.block}>
          <Group>
            {browsers.map((b) => (
              <SettingRow
                key={b.rid}
                icon="laptop"
                title={b.browserName}
                value={
                  typeof b.expiresAt === "number"
                    ? `Ends in ${timeLeftLabel(b.expiresAt, Date.now())}`
                    : lastUsedLine(b.lastUsedAt)
                }
                onPress={() =>
                  router.push({
                    pathname: "/browsers/detail",
                    params: { rid: b.rid },
                  })
                }
              />
            ))}
          </Group>
        </View>
      </ScrollView>
      <View style={styles.actions}>
        <Button
          variant="filled"
          icon="plus"
          label="Pair a browser"
          large
          full
          onPress={pair}
        />
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  content: { paddingBottom: gap.g4 },
  block: { paddingHorizontal: gap.g4, paddingTop: gap.g2 },
  actions: {
    paddingHorizontal: gap.g4,
    paddingTop: gap.g2,
    paddingBottom: gap.g3,
  },
});
