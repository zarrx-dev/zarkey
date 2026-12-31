import { useFocusEffect } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { AppState, Image, Modal, StyleSheet, View } from "react-native";
import {
  type BrowserAutofillState,
  disableAutofillService,
  getAppIcon,
  getAppLabel,
  getBrowserAutofillStates,
  indexList,
  indexSyncEntry,
  isAutofillEnabled,
  openBrowserAutofillSettings,
  openChrome,
  requestAutofillService,
} from "../../../modules/zarkey-keystore";
import { Button } from "../../components/button";
import { Group } from "../../components/group";
import { Icon } from "../../components/icon";
import { ProgressBar } from "../../components/progress-bar";
import { Screen } from "../../components/screen";
import { SectionLabel } from "../../components/section-label";
import { SettingRow } from "../../components/setting-row";
import { Sheet } from "../../components/sheet";
import { Snackbar } from "../../components/snackbar";
import { SwitchRow } from "../../components/switch-row";
import { stopAutofillCards } from "../../lib/autofill-card";
import { withoutAppLine } from "../../lib/autofill-index";
import { useSettings } from "../../lib/settings";
import { useVault } from "../../lib/vault";
import { gap, radii, useTheme } from "../../theme";
import { UnlockGate } from "../vault/unlock-gate";
import { PageFrame } from "./page-frame";

type AppRow = { packageName: string; path: string; label: string };

const CHROME = "com.android.chrome";

/** The remembered apps, named by the installed app (else the package), sorted by name. */
async function loadRows(): Promise<AppRow[]> {
  const rows = await Promise.all(
    indexList().map(async (item) => ({
      ...item,
      label: (await getAppLabel(item.packageName)) ?? item.packageName,
    })),
  );
  return rows.sort(
    (a, b) => a.label.localeCompare(b.label) || a.path.localeCompare(b.path),
  );
}

/** The app's own launcher icon, or a plain phone glyph when the app is not installed. */
function AppIconTile({ packageName }: { packageName: string }) {
  const { colors } = useTheme();
  const [uri, setUri] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    void getAppIcon(packageName).then((found) => {
      if (live) setUri(found);
    });
    return () => {
      live = false;
    };
  }, [packageName]);

  return (
    <View style={styles.tile}>
      {uri ? (
        <Image source={{ uri }} style={styles.tileImage} resizeMode="cover" />
      ) : (
        <Icon name="phone" color={colors.primary} />
      )}
    </View>
  );
}

/**
 * Removes the `app:` line from the entry (a normal save, after unlock) and drops the pairing from
 * the index. Reports whether it worked.
 */
function ForgetRunner({
  row,
  onDone,
}: {
  row: AppRow;
  onDone: (ok: boolean) => void;
}) {
  const { read, save } = useVault();
  const started = useRef(false);
  const { path } = row;

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const run = async () => {
      const entry = await read(path);
      const next = withoutAppLine(entry);
      if (next) {
        // Nothing removed means nothing would be committed: that is a failure, not a success.
        if (next.fields.length >= entry.fields.length) {
          throw new Error("Unchanged");
        }
        const saved = await save(next, path, path, { awaitPush: true });
        if (!saved.ok) throw new Error("Not saved");
      }
      // Reading the entry also reports its `app:` line to the index in the background, and that
      // report can land after ours and bring the pairing back. Drop it until it stays gone.
      for (let attempt = 0; attempt < 6; attempt++) {
        await indexSyncEntry(path, null);
        await new Promise((resolve) => setTimeout(resolve, 150));
        if (!indexList().some((item) => item.path === path)) return;
      }
      throw new Error("Still remembered");
    };
    const timeout = new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error("Timed out")), 45_000),
    );
    Promise.race([run(), timeout]).then(
      () => onDone(true),
      () => onDone(false),
    );
  }, [read, save, path, onDone]);

  return (
    <Screen>
      <ProgressBar value={55} />
    </Screen>
  );
}

/** Settings, Autofill (design 2026-12-29-10). */
export function AutofillScreen() {
  const { settings, update } = useSettings();
  const [enabled, setEnabled] = useState(false);
  const [rows, setRows] = useState<AppRow[]>([]);
  const [browsers, setBrowsers] = useState<BrowserAutofillState[]>([]);
  const [selected, setSelected] = useState<AppRow | null>(null);
  const [forgetting, setForgetting] = useState<AppRow | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const refresh = useCallback(() => {
    setEnabled(isAutofillEnabled());
    void loadRows().then(setRows);
    // Chrome keeps its row without a value; other browsers that cannot say are left out.
    void getBrowserAutofillStates().then((found) =>
      setBrowsers(
        found.filter(
          (browser) => browser.state !== null || browser.packageName === CHROME,
        ),
      ),
    );
  }, []);

  useFocusEffect(refresh);

  // Coming back from Android's own screen.
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") refresh();
    });
    return () => subscription.remove();
  }, [refresh]);

  const toggleService = () => {
    if (enabled) {
      disableAutofillService();
      // Turned off on purpose: the vault does not offer it again.
      stopAutofillCards();
      setEnabled(isAutofillEnabled());
    } else {
      requestAutofillService();
    }
  };

  const openBrowser = (packageName: string) => {
    if (openBrowserAutofillSettings(packageName)) return;
    if (packageName === CHROME) openChrome();
  };

  const onForgotten = useCallback(
    (ok: boolean) => {
      setForgetting(null);
      if (!ok) setMessage("Could not forget this app");
      refresh();
    },
    [refresh],
  );

  return (
    <PageFrame
      title="Autofill"
      overlay={
        <>
          <Sheet
            visible={selected !== null}
            onClose={() => setSelected(null)}
            title={selected?.label ?? ""}
            sub={selected?.path}
            actions={
              <>
                <Button
                  variant="text"
                  label="Cancel"
                  onPress={() => setSelected(null)}
                />
                <Button
                  variant="danger"
                  label="Forget"
                  onPress={() => {
                    const row = selected;
                    setSelected(null);
                    if (row) setForgetting(row);
                  }}
                />
              </>
            }
          />
          {/* A modal of its own, like the sheet: it always draws above the page. */}
          <Modal
            visible={forgetting !== null}
            animationType="none"
            statusBarTranslucent
            navigationBarTranslucent
            onRequestClose={() => setForgetting(null)}
          >
            {forgetting ? (
              <UnlockGate onBack={() => setForgetting(null)}>
                <ForgetRunner row={forgetting} onDone={onForgotten} />
              </UnlockGate>
            ) : null}
          </Modal>
          <Snackbar
            visible={message !== null}
            text={message ?? ""}
            icon="alert"
            onDismiss={() => setMessage(null)}
          />
        </>
      }
    >
      {/* Not Body: its flexGrow would push the next section far down the page. */}
      <View style={styles.block}>
        <Group>
          <SwitchRow
            icon="user"
            title="Use Zarkey for autofill"
            value={enabled}
            onValueChange={toggleService}
          />
          <SwitchRow
            icon="download"
            title="Offer to save new logins"
            value={settings.offerSaveLogins}
            onValueChange={(offerSaveLogins) => update({ offerSaveLogins })}
          />
          <SwitchRow
            icon="clock"
            title="Copy one-time code after filling"
            value={settings.copyCodeAfterFill}
            onValueChange={(copyCodeAfterFill) => update({ copyCodeAfterFill })}
          />
        </Group>
      </View>
      {enabled && browsers.length > 0 ? (
        <>
          <SectionLabel text="Browsers" />
          <View style={styles.block}>
            <Group>
              {browsers.map((browser) => (
                <SettingRow
                  key={browser.packageName}
                  leading={<AppIconTile packageName={browser.packageName} />}
                  title={browser.label}
                  value={
                    browser.state === null
                      ? undefined
                      : browser.state === "on"
                        ? "On"
                        : "Off"
                  }
                  onPress={() => openBrowser(browser.packageName)}
                />
              ))}
            </Group>
          </View>
        </>
      ) : null}
      {rows.length > 0 ? (
        <>
          <SectionLabel text="Remembered apps" />
          <View style={styles.block}>
            <Group>
              {rows.map((row) => (
                <SettingRow
                  key={`${row.packageName}:${row.path}`}
                  leading={<AppIconTile packageName={row.packageName} />}
                  title={row.label}
                  value={row.path}
                  onPress={() => setSelected(row)}
                />
              ))}
            </Group>
          </View>
        </>
      ) : null}
    </PageFrame>
  );
}

const styles = StyleSheet.create({
  block: { paddingHorizontal: gap.g4 },
  tile: {
    width: 32,
    height: 32,
    alignItems: "center",
    justifyContent: "center",
  },
  tileImage: { width: 32, height: 32, borderRadius: radii.sm },
});
