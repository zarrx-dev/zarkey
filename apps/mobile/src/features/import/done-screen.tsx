import { Redirect, useRouter } from "expo-router";
import { useState } from "react";
import { StyleSheet, View } from "react-native";
import { Banner } from "../../components/banner";
import { Button } from "../../components/button";
import { Result } from "../../components/result";
import { Screen } from "../../components/screen";
import { gap } from "../../theme";
import { useImport } from "./import-flow";
import { countText } from "./labels";

/** Done: the counts and the reminder to delete the file (design 2026-12-19-02). */
export function DoneScreen() {
  const router = useRouter();
  const flow = useImport();
  const [deleted, setDeleted] = useState(false);
  const { outcome } = flow;
  if (!outcome) return <Redirect href="/import" />;

  const merged = outcome.merged + outcome.replaced;
  const text = [
    merged > 0 ? `${merged} merged` : null,
    outcome.unchanged > 0 ? `${outcome.unchanged} already there` : null,
    flow.kind === "codes" && flow.scan.skipped > 0
      ? `${flow.scan.skipped} left out`
      : null,
  ]
    .filter(Boolean)
    .join(" · ");

  // Leaving the /import layout wipes what is left of the session.
  const openVault = () => router.replace("/");

  return (
    <Screen bottom>
      <View style={styles.body}>
        <Result state="ok" title={`${outcome.added} added`} text={text} />
        {outcome.failed.length > 0 ? (
          <Banner
            tone="error"
            icon="alert"
            title={`${countText(outcome.failed.length, "entry", "entries")} not imported`}
          />
        ) : null}
        {flow.pushFailed ? <Banner icon="sync" title="Not pushed yet" /> : null}
        {flow.fileName && !deleted ? (
          <Banner
            tone="error"
            icon="alert"
            title={`Delete ${flow.fileName}`}
            text={
              flow.deleteFailed
                ? "It could not be deleted here. Delete it in your Files app."
                : flow.fileProtected
                  ? undefined
                  : flow.kind === "codes"
                    ? "It holds every one-time code in plain text."
                    : "It holds every password in plain text."
            }
          >
            {flow.fileDeletable && !flow.deleteFailed ? (
              <Button
                variant="text"
                label="Delete file"
                small
                onPress={() => setDeleted(flow.deleteFile())}
              />
            ) : null}
          </Banner>
        ) : null}
      </View>
      <View style={styles.actions}>
        <Button
          variant="filled"
          label="Open vault"
          large
          full
          onPress={openVault}
        />
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  body: { flex: 1, justifyContent: "center", gap: 8, padding: gap.g4 },
  actions: { paddingHorizontal: gap.g4, paddingBottom: gap.g4 },
});
