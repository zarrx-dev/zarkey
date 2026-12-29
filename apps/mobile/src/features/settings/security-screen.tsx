import { useState } from "react";
import { Group } from "../../components/group";
import { SettingRow } from "../../components/setting-row";
import { SwitchRow } from "../../components/switch-row";
import { encryptNamesEnabled, setEncryptNames } from "../../lib/encrypt-names";
import { useSession } from "../../lib/session";
import { useSettings } from "../../lib/settings";
import {
  clearClipboardOptions,
  labelOf,
  lockAfterOptions,
  lockRowValue,
  passphrasePeriodOptions,
} from "./format";
import { OptionSheet } from "./option-sheet";
import { Body, PageFrame } from "./page-frame";

type SheetKey = "lock" | "passphrase" | "clipboard";

export function SecurityScreen() {
  const { settings, update } = useSettings();
  // A key kept without a passphrase has nothing to ask for or forget.
  const hasPassphrase = useSession().keyProtected !== false;
  const [open, setOpen] = useState<SheetKey | null>(null);
  const close = () => setOpen(null);
  const [encryptNames, setEncryptNamesShown] = useState(encryptNamesEnabled);

  return (
    <PageFrame
      title="Security"
      overlay={
        <>
          <OptionSheet
            visible={open === "lock"}
            title="Stay unlocked"
            options={lockAfterOptions}
            value={settings.lockAfter}
            onSelect={(lockAfter) => update({ lockAfter })}
            onClose={close}
          />
          <OptionSheet
            visible={open === "passphrase"}
            title="Ask for passphrase"
            options={passphrasePeriodOptions}
            value={settings.passphrasePeriod}
            onSelect={(passphrasePeriod) => update({ passphrasePeriod })}
            onClose={close}
          />
          <OptionSheet
            visible={open === "clipboard"}
            title="Clear clipboard after"
            options={clearClipboardOptions}
            value={settings.clearClipboard}
            onSelect={(clearClipboard) => update({ clearClipboard })}
            onClose={close}
          />
        </>
      }
    >
      <Body>
        <Group>
          <SettingRow
            icon="lock"
            title="Stay unlocked"
            value={lockRowValue(settings.lockAfter)}
            onPress={() => setOpen("lock")}
          />
          {hasPassphrase ? (
            <SettingRow
              icon="key"
              title="Ask for passphrase"
              value={labelOf(
                passphrasePeriodOptions,
                settings.passphrasePeriod,
              )}
              onPress={() => setOpen("passphrase")}
            />
          ) : null}
          <SettingRow
            icon="copy"
            title="Clear clipboard after"
            value={labelOf(clearClipboardOptions, settings.clearClipboard)}
            onPress={() => setOpen("clipboard")}
          />
        </Group>
        <Group>
          <SwitchRow
            icon="user"
            title="Encrypt usernames"
            value={encryptNames}
            onValueChange={(on) => {
              setEncryptNames(on);
              setEncryptNamesShown(encryptNamesEnabled());
            }}
          />
          {hasPassphrase ? (
            <SwitchRow
              icon="lock"
              title="Passphrase after restart"
              value={settings.passphraseAfterRestart}
              onValueChange={(passphraseAfterRestart) =>
                update({ passphraseAfterRestart })
              }
            />
          ) : null}
          <SwitchRow
            icon="camera"
            title="Block screenshots"
            value={settings.blockScreenshots}
            onValueChange={(blockScreenshots) => update({ blockScreenshots })}
          />
        </Group>
      </Body>
    </PageFrame>
  );
}
