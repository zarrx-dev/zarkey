import { Group } from "../../components/group";
import { SettingRow } from "../../components/setting-row";
import { licences } from "./about-screen";
import { Body, PageFrame } from "./page-frame";

export function LicencesScreen() {
  return (
    <PageFrame title="Open-source licences">
      <Body>
        <Group>
          {licences.map((item) => (
            <SettingRow
              key={item.name}
              icon={item.icon}
              title={item.name}
              value={item.licence}
              noChevron
            />
          ))}
        </Group>
      </Body>
    </PageFrame>
  );
}
