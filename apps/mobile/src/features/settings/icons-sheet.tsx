import { Group } from "../../components/group";
import { Sheet } from "../../components/sheet";
import { SwitchRow } from "../../components/switch-row";
import { clearSiteIcons } from "../../lib/site-icons";

type IconsSheetProps = {
  visible: boolean;
  appIcons: boolean;
  siteIcons: boolean;
  onChange: (patch: { appIcons?: boolean; siteIcons?: boolean }) => void;
  onClose: () => void;
};

/** Value text of the Icons row. */
export function iconsSummary(appIcons: boolean, siteIcons: boolean): string {
  if (appIcons && siteIcons) return "App and site icons";
  if (appIcons) return "App icons";
  if (siteIcons) return "Site icons";
  return "Built-in only";
}

/** Bottom sheet with the two icon switches. Turning off site icons deletes the downloaded ones. */
export function IconsSheet({
  visible,
  appIcons,
  siteIcons,
  onChange,
  onClose,
}: IconsSheetProps) {
  return (
    <Sheet visible={visible} onClose={onClose} title="Icons">
      <Group>
        <SwitchRow
          icon="phone"
          title="App icons"
          value={appIcons}
          onValueChange={(value) => onChange({ appIcons: value })}
        />
        <SwitchRow
          icon="download"
          title="Download site icons"
          value={siteIcons}
          onValueChange={(value) => {
            if (!value) clearSiteIcons();
            onChange({ siteIcons: value });
          }}
        />
      </Group>
    </Sheet>
  );
}
