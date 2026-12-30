import { useState } from "react";
import { Group } from "../../components/group";
import { SettingRow } from "../../components/setting-row";
import { SwitchRow } from "../../components/switch-row";
import { recentEnabled, setRecentEnabled } from "../../lib/recent";
import {
  preferenceToTheme,
  themeToPreference,
  useSettings,
} from "../../lib/settings";
import { labelOf, themeOptions, vaultListOptions } from "./format";
import { IconsSheet, iconsSummary } from "./icons-sheet";
import { OptionSheet } from "./option-sheet";
import { Body, PageFrame } from "./page-frame";

type SheetKey = "theme" | "vaultList" | "icons";

/** How the app looks: theme, vault list, icons and recently used. */
export function AppearanceScreen() {
  const { settings, update } = useSettings();
  const [open, setOpen] = useState<SheetKey | null>(null);
  const close = () => setOpen(null);
  const [recent, setRecent] = useState(recentEnabled);
  const preference = themeToPreference(settings.theme);

  return (
    <PageFrame
      title="Appearance"
      overlay={
        <>
          <OptionSheet
            visible={open === "theme"}
            title="Theme"
            options={themeOptions}
            value={preference}
            onSelect={(value) => update({ theme: preferenceToTheme(value) })}
            onClose={close}
          />
          <OptionSheet
            visible={open === "vaultList"}
            title="Vault list"
            options={vaultListOptions}
            value={settings.vaultListStyle}
            onSelect={(value) => update({ vaultListStyle: value })}
            onClose={close}
          />
          <IconsSheet
            visible={open === "icons"}
            appIcons={settings.appIcons}
            siteIcons={settings.siteIcons}
            onChange={update}
            onClose={close}
          />
        </>
      }
    >
      <Body>
        <Group>
          <SettingRow
            icon="sun"
            title="Theme"
            value={labelOf(themeOptions, preference)}
            onPress={() => setOpen("theme")}
          />
          <SettingRow
            icon="folder"
            title="Vault list"
            value={labelOf(vaultListOptions, settings.vaultListStyle)}
            onPress={() => setOpen("vaultList")}
          />
          <SettingRow
            icon="globe"
            title="Icons"
            value={iconsSummary(settings.appIcons, settings.siteIcons)}
            onPress={() => setOpen("icons")}
          />
          <SwitchRow
            icon="history"
            title="Recently used"
            value={recent}
            onValueChange={(on) => {
              setRecentEnabled(on);
              setRecent(recentEnabled());
            }}
          />
        </Group>
      </Body>
    </PageFrame>
  );
}
