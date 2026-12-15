import { useLocalSearchParams, useRouter } from "expo-router";
import { useState } from "react";
import { StyleSheet, Text } from "react-native";
import { Button } from "../../components/button";
import { Dialog } from "../../components/dialog";
import { DurationField } from "../../components/duration-field";
import { Group } from "../../components/group";
import { SettingRow } from "../../components/setting-row";
import { Sheet } from "../../components/sheet";
import { Snackbar } from "../../components/snackbar";
import { TextField } from "../../components/text-field";
import {
  BROWSER_NAME_MAX,
  browserDescription,
  listBrowsers,
  type PairedBrowser,
  pairedDate,
  readBrowserSecrets,
  removeBrowserRecord,
  renameBrowser,
  setBrowserEndTime,
} from "../../lib/browsers";
import { endTimeText, lastUsedText } from "../../lib/last-used-time";
import {
  DEFAULT_PAIRING_TIME,
  endTimeFor,
  type PairingTime,
  pairingTimes,
} from "../../lib/pairing-time";
import { removePairing } from "../../lib/relay-client";
import { sans, type Theme, useStyles } from "../../theme";
import { isDevVariant } from "../settings/app-info";
import { Body, PageFrame } from "../settings/page-frame";

const TIMES = pairingTimes(isDevVariant());
const FAILED_TEXT = "Removed here, but the relay could not be told";

export function BrowserDetailScreen() {
  const router = useRouter();
  const { rid } = useLocalSearchParams<{ rid: string }>();
  const [browser, setBrowser] = useState<PairedBrowser | undefined>(() =>
    listBrowsers().find((b) => b.rid === rid),
  );
  const [renaming, setRenaming] = useState(false);
  const [draft, setDraft] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [failed, setFailed] = useState(false);
  const [changingEnd, setChangingEnd] = useState(false);
  const [choice, setChoice] = useState<PairingTime>(DEFAULT_PAIRING_TIME);
  const [saving, setSaving] = useState(false);
  const [changeEndFailed, setChangeEndFailed] = useState(false);
  const styles = useStyles(makeStyles);

  if (!browser) {
    return (
      <PageFrame title="Browser">
        <Body>{null}</Body>
      </PageFrame>
    );
  }

  // Older pairings have no phone token, so their end time cannot be changed.
  const timed =
    typeof browser.expiresAt === "number" &&
    browser.phoneTokenHash !== undefined;

  const saveEndTime = async () => {
    setSaving(true);
    setChangeEndFailed(false);
    const result = await setBrowserEndTime(
      browser.rid,
      endTimeFor(choice, Date.now()),
    );
    setSaving(false);
    if (result === "failed") {
      setChangeEndFailed(true);
      return;
    }
    setChangingEnd(false);
    if (result === "ended") {
      router.back();
      return;
    }
    setBrowser(listBrowsers().find((b) => b.rid === browser.rid));
  };

  const saveName = () => {
    if (renameBrowser(browser.rid, draft)) {
      setBrowser(listBrowsers().find((b) => b.rid === browser.rid));
      setRenaming(false);
    }
  };

  const remove = async () => {
    setConfirming(false);
    setRemoving(true);
    let relayFailed = false;
    if (browser.registered) {
      try {
        const { t } = await readBrowserSecrets(browser);
        await removePairing(browser.relayUrl, { rid: browser.rid, token: t });
      } catch {
        relayFailed = true;
      }
    }
    // The local record goes whatever the relay said.
    removeBrowserRecord(browser.rid);
    if (relayFailed) {
      setFailed(true);
    } else {
      router.back();
    }
  };

  return (
    <PageFrame
      title={browser.browserName}
      actions={
        <Button
          variant="danger-outlined"
          icon="trash"
          label="Remove"
          large
          full
          disabled={removing}
          onPress={() => setConfirming(true)}
        />
      }
      overlay={
        <>
          <Sheet
            visible={changingEnd}
            onClose={() => setChangingEnd(false)}
            title="Change end time"
            actions={
              <>
                <Button
                  variant="text"
                  label="Cancel"
                  onPress={() => setChangingEnd(false)}
                />
                <Button
                  variant="filled"
                  label="Save"
                  disabled={saving}
                  onPress={() => void saveEndTime()}
                />
              </>
            }
          >
            <DurationField
              label="Unpair after"
              options={TIMES.map((t) => t.label)}
              selected={choice.label}
              onSelect={(label) =>
                setChoice(TIMES.find((t) => t.label === label) ?? choice)
              }
            />
            {changeEndFailed ? (
              <Text style={styles.error}>Could not set the end time</Text>
            ) : null}
          </Sheet>
          <Sheet
            visible={renaming}
            onClose={() => setRenaming(false)}
            title="Rename browser"
            actions={
              <>
                <Button
                  variant="text"
                  label="Cancel"
                  onPress={() => setRenaming(false)}
                />
                <Button
                  variant="filled"
                  label="Save"
                  disabled={draft.trim() === ""}
                  onPress={saveName}
                />
              </>
            }
          >
            <TextField
              label="Name"
              value={draft}
              autoFocus
              maxLength={BROWSER_NAME_MAX}
              returnKeyType="done"
              onChangeText={setDraft}
              onSubmitEditing={saveName}
            />
          </Sheet>
          <Dialog
            visible={confirming}
            onClose={() => setConfirming(false)}
            icon="trash"
            title={`Remove ${browser.browserName}?`}
            actions={
              <>
                <Button
                  variant="text"
                  label="Cancel"
                  onPress={() => setConfirming(false)}
                />
                <Button
                  variant="danger"
                  label="Remove browser"
                  onPress={() => void remove()}
                />
              </>
            }
          />
          <Snackbar
            visible={failed}
            icon="alert"
            text={FAILED_TEXT}
            onDismiss={() => router.back()}
          />
        </>
      }
    >
      <Body>
        <Group>
          <SettingRow
            icon="edit"
            title="Rename"
            value={browser.browserName}
            onPress={() => {
              setDraft(browser.browserName);
              setRenaming(true);
            }}
          />
          {timed && typeof browser.expiresAt === "number" ? (
            <SettingRow
              icon="clock"
              title="Ends"
              value={endTimeText(browser.expiresAt)}
              onPress={() => {
                if (removing) return;
                setChoice(DEFAULT_PAIRING_TIME);
                setChangeEndFailed(false);
                setChangingEnd(true);
              }}
            />
          ) : null}
          <SettingRow
            icon="clock"
            title="Last used"
            value={lastUsedText(browser.lastUsedAt)}
            noChevron
          />
          <SettingRow
            icon="history"
            title="Paired"
            value={pairedDate(browser.pairedAt)}
            noChevron
          />
          <SettingRow
            icon="shield"
            title="Sign-ins approved"
            value={String(browser.sentCount ?? 0)}
            noChevron
          />
          <SettingRow
            icon="globe"
            title="Browser"
            value={browserDescription(browser)}
            noChevron
          />
        </Group>
      </Body>
    </PageFrame>
  );
}

const makeStyles = ({ colors }: Theme) =>
  StyleSheet.create({
    error: {
      ...sans(13.5, { weight: 500 }),
      marginHorizontal: 4,
      marginTop: 8,
      color: colors.errorText,
    },
  });
