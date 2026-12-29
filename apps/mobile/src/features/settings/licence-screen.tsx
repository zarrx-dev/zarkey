import { useLocalSearchParams } from "expo-router";
import { useMemo } from "react";
import { FlatList, StyleSheet, Text } from "react-native";
import { contentMaxWidth, gap, mono, type Theme, useStyles } from "../../theme";
import { licenceDocument, textChunks } from "./licence-data";
import { PageFrame } from "./page-frame";

/** The full licence text of one row of the licences list. */
export function LicenceScreen() {
  const { group, index } = useLocalSearchParams<{
    group: string;
    index: string;
  }>();
  const styles = useStyles(makeStyles);
  const page = useMemo(() => {
    const found = licenceDocument(
      group === "data" ? "data" : "libraries",
      Number(index),
    );
    return {
      title: found?.title ?? "Licence",
      chunks: textChunks(found?.parts ?? []),
    };
  }, [group, index]);
  return (
    <PageFrame title={page.title} scroll={false}>
      <FlatList
        data={page.chunks}
        keyExtractor={(_, i) => String(i)}
        contentContainerStyle={styles.content}
        renderItem={({ item }) => (
          <Text selectable style={styles.text}>
            {item}
          </Text>
        )}
      />
    </PageFrame>
  );
}

const makeStyles = ({ colors }: Theme) =>
  StyleSheet.create({
    content: {
      paddingHorizontal: 20,
      paddingTop: 4,
      paddingBottom: gap.g4,
      width: "100%",
      maxWidth: contentMaxWidth,
      alignSelf: "center",
    },
    text: {
      ...mono(13, { leading: 1.55 }),
      color: colors.onSurface,
      paddingBottom: 20,
    },
  });
