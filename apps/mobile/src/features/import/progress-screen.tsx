import { Redirect, useRouter } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { BackHandler, StyleSheet, View } from "react-native";
import { Button } from "../../components/button";
import { LargeTitle } from "../../components/large-title";
import { ProgressPanel } from "../../components/progress-panel";
import { Result } from "../../components/result";
import { Screen } from "../../components/screen";
import { TopBar } from "../../components/top-bar";
import { describeError } from "../../lib/git-sync";
import { gap } from "../../theme";
import { useImport } from "./import-flow";

/** Importing: encrypting, then pushing (design 2026-12-19-02). */
export function ProgressScreen() {
  const router = useRouter();
  const flow = useImport();
  const started = useRef(false);
  const [failed, setFailed] = useState(false);
  const [failureMessage, setFailureMessage] = useState("");
  const { run } = flow;

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    run().then(
      () => router.replace("/import/done"),
      (error: unknown) => {
        setFailureMessage(describeError(error));
        setFailed(true);
      },
    );
  }, [run, router]);

  // The write cannot be stopped half way, so back does nothing until it ends.
  useEffect(() => {
    const subscription = BackHandler.addEventListener(
      "hardwareBackPress",
      () => !failed,
    );
    return () => subscription.remove();
  }, [failed]);

  if (!flow.preview) return <Redirect href="/import" />;
  const total = flow.preview.total;

  if (failed) {
    return (
      <Screen bottom>
        <TopBar onBack={() => router.back()} />
        <View style={styles.center}>
          <Result
            state="failed"
            title="Import failed"
            text={failureMessage}
            monoText
          />
        </View>
        <View style={styles.actions}>
          <Button
            variant="filled"
            label="Back"
            large
            full
            onPress={() => router.back()}
          />
        </View>
      </Screen>
    );
  }

  const pushing = flow.phase === "pushing";
  return (
    <Screen bottom>
      <TopBar />
      <LargeTitle text="Importing" />
      <View style={styles.panel}>
        <ProgressPanel
          count={pushing ? total : 0}
          total={total}
          chip={pushing ? "Pushing" : "Encrypting"}
          chipIcon={pushing ? "sync" : "lock"}
        />
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  panel: { paddingHorizontal: gap.g5, paddingTop: gap.g4 },
  center: { flex: 1, justifyContent: "center" },
  actions: { paddingHorizontal: gap.g4, paddingBottom: gap.g4 },
});
