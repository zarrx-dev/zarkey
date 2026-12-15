import { Redirect, useRouter } from "expo-router";
import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { Button } from "../../components/button";
import { Screen } from "../../components/screen";
import { SiteTile } from "../../components/site-tile";
import { directoryExists, fileExists } from "../../lib/files";
import { appPaths } from "../../lib/paths";
import { sans, type Theme, useStyles } from "../../theme";

type Start = "welcome" | "phone-key" | "vault";

/** Where setup begins, decided once when the screen opens. */
function firstStep(): Start {
  const store = directoryExists(appPaths.store);
  const key = fileExists(appPaths.phoneSecretKey);
  if (store && key) return "vault";
  if (store) return "phone-key";
  return "welcome";
}

/** First screen of setup (design 03, welcome). */
export function WelcomeScreen() {
  const router = useRouter();
  const styles = useStyles(makeStyles);
  const [start] = useState(firstStep);

  if (start === "vault") return <Redirect href="/" />;
  if (start === "phone-key") {
    return <Redirect href="/setup/phone-key?mode=clone" />;
  }

  return (
    <Screen bottom>
      <View style={styles.center}>
        <SiteTile kind="vault" size="xl" />
        <Text accessibilityRole="header" style={styles.display}>
          Zarkey
        </Text>
      </View>
      <View style={styles.actions}>
        <Button
          variant="filled"
          label="Set up Zarkey"
          large
          full
          onPress={() => router.push("/setup/store")}
        />
      </View>
    </Screen>
  );
}

const makeStyles = ({ colors }: Theme) =>
  StyleSheet.create({
    center: {
      flex: 1,
      alignItems: "center",
      justifyContent: "center",
      gap: 24,
    },
    display: {
      ...sans(48, { weight: 700, axis: "display", tracking: -0.02 }),
      color: colors.onSurface,
    },
    actions: { paddingHorizontal: 16, paddingBottom: 16 },
  });
