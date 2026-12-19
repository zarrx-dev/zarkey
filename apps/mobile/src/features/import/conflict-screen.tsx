import { Redirect, useLocalSearchParams, useRouter } from "expo-router";
import { useMemo, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { Button } from "../../components/button";
import { FieldRow } from "../../components/field-row";
import { Group } from "../../components/group";
import { IconButton } from "../../components/icon-button";
import { SectionLabel } from "../../components/section-label";
import { SiteTile } from "../../components/site-tile";
import { describeEntry } from "../../lib/entry-path";
import { sans, type Theme, useStyles } from "../../theme";
import { Body, PageFrame } from "../settings/page-frame";
import { useImport } from "./import-flow";
import { differenceLabel, isSecretField } from "./labels";

const MASK = "••••••••••";

type Side = "current" | "imported";

/** One conflict opened: the fields that differ, side by side (design 2026-12-19-02). */
export function ConflictScreen() {
  const router = useRouter();
  const styles = useStyles(makeStyles);
  const flow = useImport();
  const { name } = useLocalSearchParams<{ name: string }>();
  const [revealed, setRevealed] = useState<string | null>(null);
  const { conflictDetail } = flow;
  const detail = useMemo(
    () => (name ? conflictDetail(name) : undefined),
    [name, conflictDetail],
  );
  if (!name || !detail) return <Redirect href="/import" />;

  const shown = describeEntry(name);
  const choose = (useImported: boolean) => {
    flow.setChoice(name, useImported);
    router.back();
  };

  return (
    <PageFrame
      title="Conflict"
      actions={
        <View style={styles.pair}>
          <Button
            variant="outlined"
            label="Keep current"
            large
            grow
            onPress={() => choose(false)}
          />
          <Button
            variant="filled"
            label="Use imported"
            large
            grow
            onPress={() => choose(true)}
          />
        </View>
      }
    >
      <View style={styles.head}>
        <SiteTile
          kind={shown.kind}
          letters={shown.letters}
          icon={{ path: name }}
          size="lg"
        />
        <View style={styles.headText}>
          <Text style={styles.title}>{shown.title}</Text>
          {shown.name ? <Text style={styles.name}>{shown.name}</Text> : null}
        </View>
      </View>
      <Body>
        {detail.differing.map((field) => {
          const secret = isSecretField(field.key);
          const label = differenceLabel(field.key);
          const sides: { side: Side; tag: string; value: string }[] = [
            { side: "current", tag: "Current", value: field.current },
            { side: "imported", tag: "Imported", value: field.imported },
          ];
          return (
            <View key={field.key} style={styles.diff}>
              <Text style={styles.diffLabel}>{label}</Text>
              {sides.map(({ side, tag, value }, index) => {
                const id = `${field.key}:${side}`;
                const open = !secret || revealed === id;
                return (
                  <View
                    key={side}
                    style={[styles.side, index > 0 && styles.sideRule]}
                  >
                    <View
                      style={[styles.tag, side === "imported" && styles.tagNew]}
                    >
                      <Text
                        style={[
                          styles.tagText,
                          side === "imported" && styles.tagTextNew,
                        ]}
                      >
                        {tag}
                      </Text>
                    </View>
                    <Text
                      style={[styles.value, !open && styles.masked]}
                      selectable={open}
                    >
                      {open ? value : MASK}
                    </Text>
                    {secret ? (
                      <IconButton
                        icon={open ? "eye-off" : "eye"}
                        label={`${open ? "Hide" : "Show"} ${tag.toLowerCase()} ${label.toLowerCase()}`}
                        onPress={() => setRevealed(open ? null : id)}
                      />
                    ) : null}
                  </View>
                );
              })}
            </View>
          );
        })}
      </Body>
      {detail.added.length > 0 ? (
        <>
          <SectionLabel text="Added from import" />
          <Body>
            <Group>
              {detail.added.map((field) => {
                const secret = isSecretField(field.key);
                const id = `added:${field.key}`;
                const open = !secret || revealed === id;
                return (
                  <FieldRow
                    key={field.key}
                    icon={field.key === "otp" ? "clock" : "note"}
                    label={differenceLabel(field.key)}
                    value={open ? field.value : MASK}
                    kind={open ? undefined : "masked"}
                  >
                    {secret ? (
                      <IconButton
                        icon={open ? "eye-off" : "eye"}
                        label={`${open ? "Hide" : "Show"} ${differenceLabel(field.key).toLowerCase()}`}
                        onPress={() => setRevealed(open ? null : id)}
                      />
                    ) : null}
                  </FieldRow>
                );
              })}
            </Group>
          </Body>
        </>
      ) : null}
    </PageFrame>
  );
}

const makeStyles = ({ colors, radii }: Theme) =>
  StyleSheet.create({
    pair: { flexDirection: "row", gap: 12 },
    head: {
      flexDirection: "row",
      alignItems: "center",
      gap: 16,
      paddingHorizontal: 24,
      paddingTop: 6,
      paddingBottom: 16,
    },
    headText: { flex: 1, minWidth: 0 },
    title: {
      ...sans(30, {
        weight: 600,
        axis: "headline",
        tracking: -0.015,
        leading: 1.05,
      }),
      color: colors.onSurface,
    },
    name: {
      ...sans(18),
      marginTop: 2,
      color: colors.onSurfaceVariant,
    },
    diff: {
      marginBottom: 8,
      paddingTop: 12,
      paddingHorizontal: 16,
      paddingBottom: 4,
      borderRadius: radii.xl,
      backgroundColor: colors.surfaceContainer,
    },
    diffLabel: {
      ...sans(12.5, { weight: 500, leading: 1.2 }),
      color: colors.onSurfaceVariant,
    },
    side: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      minHeight: 52,
      paddingVertical: 4,
      marginTop: 6,
    },
    sideRule: {
      marginTop: 8,
      borderTopWidth: 1,
      borderTopColor: colors.outlineVariant,
    },
    tag: {
      width: 76,
      minHeight: 28,
      alignItems: "center",
      justifyContent: "center",
      borderRadius: radii.sm,
      backgroundColor: colors.secondaryContainer,
    },
    tagNew: { backgroundColor: colors.primaryContainer },
    tagText: {
      ...sans(12.5, { weight: 600 }),
      color: colors.onSecondaryContainer,
    },
    tagTextNew: { color: colors.onPrimaryContainer },
    value: {
      ...sans(15.5, { leading: 1.3 }),
      flex: 1,
      minWidth: 0,
      color: colors.onSurface,
    },
    masked: { letterSpacing: 0.14 * 15.5 },
  });
