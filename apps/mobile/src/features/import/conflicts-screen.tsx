import { Redirect, useRouter } from "expo-router";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { Button } from "../../components/button";
import { Icon } from "../../components/icon";
import { Segmented } from "../../components/segmented";
import { SiteTile } from "../../components/site-tile";
import { describeEntry } from "../../lib/entry-path";
import { sans, type Theme, useStyles, useTheme } from "../../theme";
import { PageFrame } from "../settings/page-frame";
import { useImport } from "./import-flow";
import { countText, differenceWord } from "./labels";

const CHOICES = ["Current", "Imported"];

/** Conflicts list: one choice per entry, or one for all (design 2026-12-19-02). */
export function ConflictsScreen() {
  const router = useRouter();
  const { colors } = useTheme();
  const styles = useStyles(makeStyles);
  const flow = useImport();
  const conflicts = flow.report?.conflicts ?? [];
  if (!flow.preview) return <Redirect href="/import" />;

  return (
    <PageFrame
      title={countText(conflicts.length, "conflict", "conflicts")}
      actions={
        <Button
          variant="filled"
          label="Import"
          large
          full
          onPress={() => router.push("/import/progress")}
        />
      }
    >
      <View style={styles.bulk}>
        <Button
          variant="tonal"
          label="Keep all current"
          small
          grow
          onPress={() => flow.setAllChoices(false)}
        />
        <Button
          variant="tonal"
          label="Use all imported"
          small
          grow
          onPress={() => flow.setAllChoices(true)}
        />
      </View>
      <View style={styles.list}>
        {conflicts.map((conflict) => {
          const shown = describeEntry(conflict.name);
          const fields = conflict.keys.map(differenceWord).join(", ");
          return (
            <View key={conflict.name} style={styles.card}>
              <Pressable
                accessibilityRole="button"
                onPress={() =>
                  router.push({
                    pathname: "/import/conflict",
                    params: { name: conflict.name },
                  })
                }
                android_ripple={{ color: colors.ripple }}
                style={styles.head}
              >
                <SiteTile
                  kind={shown.kind}
                  letters={shown.letters}
                  icon={{ path: conflict.name }}
                />
                <View style={styles.text}>
                  <Text style={styles.title} numberOfLines={1}>
                    {shown.title}
                  </Text>
                  <Text style={styles.sub} numberOfLines={1}>
                    {shown.name ? `${shown.name} · ${fields}` : fields}
                  </Text>
                </View>
                <Icon name="chevron" color={colors.onSurfaceVariant} />
              </Pressable>
              <View style={styles.choice}>
                <Segmented
                  options={CHOICES}
                  selected={flow.imported.has(conflict.name) ? 1 : 0}
                  marginTop={0}
                  onSelect={(index) =>
                    flow.setChoice(conflict.name, index === 1)
                  }
                />
              </View>
            </View>
          );
        })}
      </View>
    </PageFrame>
  );
}

const makeStyles = ({ colors, radii }: Theme) =>
  StyleSheet.create({
    bulk: {
      flexDirection: "row",
      gap: 12,
      paddingHorizontal: 16,
      paddingTop: 4,
    },
    list: { gap: 8, paddingHorizontal: 16, paddingTop: 12 },
    card: {
      borderRadius: radii.xl,
      backgroundColor: colors.surfaceContainer,
      overflow: "hidden",
    },
    head: {
      flexDirection: "row",
      alignItems: "center",
      gap: 14,
      minHeight: 64,
      paddingHorizontal: 16,
      paddingVertical: 8,
    },
    text: { flex: 1, minWidth: 0 },
    title: {
      ...sans(16, { weight: 500, leading: 1.25 }),
      color: colors.onSurface,
    },
    sub: {
      ...sans(13.5, { leading: 1.25 }),
      marginTop: 1,
      color: colors.onSurfaceVariant,
    },
    choice: { paddingHorizontal: 16, paddingBottom: 12 },
  });
