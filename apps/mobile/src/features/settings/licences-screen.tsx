import { useRouter } from "expo-router";
import { useMemo } from "react";
import { FlatList, Linking, StyleSheet, View } from "react-native";
import { GroupItem } from "../../components/group";
import { SectionLabel } from "../../components/section-label";
import { SettingRow } from "../../components/setting-row";
import { contentMaxWidth, gap } from "../../theme";
import { type LicenceGroup, type Licences, loadLicences } from "./licence-data";
import { PageFrame } from "./page-frame";

type Item =
  | { key: string; label: string }
  | {
      key: string;
      name: string;
      licence: string;
      index: number;
      count: number;
      onPress?: () => void;
    };

function listItems(
  licences: Licences,
  open: (group: LicenceGroup, index: number) => void,
): Item[] {
  const items: Item[] = [];
  const section = (
    label: string,
    rows: { name: string; licence: string; onPress?: () => void }[],
  ) => {
    if (!rows.length) return;
    items.push({ key: label, label });
    rows.forEach((row, index) => {
      items.push({
        ...row,
        key: `${label}:${index}`,
        index,
        count: rows.length,
      });
    });
  };
  const own = (group: LicenceGroup) =>
    licences[group].map((row, index) => ({
      name: row.name,
      licence: row.licence,
      onPress: row.texts.length ? () => open(group, index) : undefined,
    }));
  section("Libraries", own("libraries"));
  section("Fonts and data", own("data"));
  section(
    "Google libraries",
    licences.google.map((row) => ({
      name: row.name,
      licence: "Google terms",
      onPress: () => void Linking.openURL(row.url),
    })),
  );
  return items;
}

export function LicencesScreen() {
  const router = useRouter();
  const items = useMemo(
    () =>
      listItems(loadLicences(), (group, index) =>
        router.push({
          pathname: "/settings/licence",
          params: { group, index },
        }),
      ),
    [router],
  );
  return (
    <PageFrame title="Open-source licences" scroll={false}>
      <FlatList
        data={items}
        keyExtractor={(item) => item.key}
        contentContainerStyle={styles.content}
        renderItem={({ item }) =>
          "label" in item ? (
            <View style={styles.label}>
              <SectionLabel text={item.label} />
            </View>
          ) : (
            <GroupItem index={item.index} count={item.count}>
              <SettingRow
                title={item.name}
                value={item.licence}
                onPress={item.onPress}
                noChevron={!item.onPress}
              />
            </GroupItem>
          )
        }
      />
    </PageFrame>
  );
}

const styles = StyleSheet.create({
  content: {
    paddingHorizontal: gap.g4,
    paddingBottom: gap.g4,
    width: "100%",
    maxWidth: contentMaxWidth,
    alignSelf: "center",
  },
  label: { paddingBottom: gap.g3 },
});
