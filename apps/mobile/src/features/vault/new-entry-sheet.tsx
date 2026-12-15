import { useRouter } from "expo-router";
import { useEffect, useState } from "react";
import { Button } from "../../components/button";
import { Group } from "../../components/group";
import { SettingRow } from "../../components/setting-row";
import { Sheet } from "../../components/sheet";
import { ENTRY_TYPES, ID_DOCUMENTS } from "../../lib/entry-type";

type NewEntrySheetProps = {
  visible: boolean;
  onClose: () => void;
  /** Folder the new entry starts in, for example work/aws. */
  folder?: string;
};

/** The type picker of a new entry; ID document opens a second list of document types. */
export function NewEntrySheet({
  visible,
  onClose,
  folder,
}: NewEntrySheetProps) {
  const router = useRouter();
  const [ids, setIds] = useState(false);

  useEffect(() => {
    if (!visible) setIds(false);
  }, [visible]);

  const open = (type: string, doc?: string) => {
    onClose();
    router.push({
      pathname: "/entry/edit",
      params: {
        type,
        ...(doc ? { doc } : {}),
        ...(folder ? { folder } : {}),
      },
    });
  };

  return (
    <Sheet
      visible={visible}
      onClose={onClose}
      onBack={ids ? () => setIds(false) : onClose}
      title={ids ? "ID document" : "New entry"}
      actions={
        ids ? (
          <Button variant="text" label="Back" onPress={() => setIds(false)} />
        ) : undefined
      }
    >
      <Group>
        {ids
          ? ID_DOCUMENTS.map((doc) => (
              <SettingRow
                key={doc}
                icon="shield"
                title={doc}
                noChevron
                onPress={() => open("id", doc)}
              />
            ))
          : ENTRY_TYPES.map((item) => (
              <SettingRow
                key={item.kind}
                icon={item.icon}
                title={item.label}
                noChevron={item.kind !== "id"}
                onPress={() =>
                  item.kind === "id" ? setIds(true) : open(item.kind)
                }
              />
            ))}
      </Group>
    </Sheet>
  );
}
