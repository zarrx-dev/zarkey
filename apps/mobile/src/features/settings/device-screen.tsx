import { useLocalSearchParams, useRouter } from "expo-router";
import { useMemo } from "react";
import { Button } from "../../components/button";
import { Group } from "../../components/group";
import { SettingRow } from "../../components/setting-row";
import { groupFingerprint } from "./format";
import { loadKeysInfo } from "./keys-data";
import { Body, PageFrame } from "./page-frame";

export function DeviceScreen() {
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const info = useMemo(() => loadKeysInfo(), []);
  const recipient = info.recipients.find((r) => r.id === id);
  const name = recipient?.userId ?? recipient?.shortId ?? "Device";
  const canRemove =
    !!recipient && !recipient.isMe && info.recipients.length > 1;

  return (
    <PageFrame
      title={name}
      actions={
        canRemove ? (
          <Button
            variant="danger"
            icon="trash"
            label="Remove device"
            large
            full
            onPress={() =>
              router.replace({
                pathname: "/settings/remove-device",
                params: { id: recipient?.id ?? id },
              })
            }
          />
        ) : undefined
      }
    >
      <Body>
        <Group>
          <SettingRow
            icon={recipient?.isMe ? "phone" : "key"}
            title="Device"
            value={recipient?.isMe ? "This phone" : name}
            noChevron
          />
          <SettingRow
            icon="key"
            title="Fingerprint"
            value={groupFingerprint(
              recipient?.fingerprint ?? recipient?.id ?? "",
            )}
            mono
            noChevron
          />
        </Group>
      </Body>
    </PageFrame>
  );
}
