import { useEffect, useMemo, useState } from "react";
import { Button } from "../../components/button";
import { ChoiceRow } from "../../components/choice-row";
import { Sheet } from "../../components/sheet";
import { TextField } from "../../components/text-field";
import { normalizeEntryPath } from "../../lib/entry-path";
import { entryCount, type FolderCount } from "../../lib/vault-list";

type PathSheetProps = {
  visible: boolean;
  onClose: () => void;
  /** The current value of the Path field. */
  value: string;
  folders: FolderCount[];
  onDone: (path: string) => void;
  /** Title of the sheet. */
  title?: string;
  /** Label of the button that confirms. */
  actionLabel?: string;
};

/** Picker of the vault's folders; a path that is not listed makes a new folder. */
export function PathSheet({
  visible,
  onClose,
  value,
  folders,
  onDone,
  title = "Path",
  actionLabel = "Done",
}: PathSheetProps) {
  const [text, setText] = useState(value);

  useEffect(() => {
    if (visible) setText(value);
  }, [visible, value]);

  const query = normalizeEntryPath(text).toLowerCase();
  const current = normalizeEntryPath(text);
  const shown = useMemo(
    () =>
      query === ""
        ? folders
        : folders.filter((folder) => folder.path.toLowerCase().includes(query)),
    [folders, query],
  );

  return (
    <Sheet
      visible={visible}
      onClose={onClose}
      title={title}
      actions={
        <Button
          variant="filled"
          label={actionLabel}
          onPress={() => {
            onDone(text.trim());
            onClose();
          }}
        />
      }
    >
      <TextField
        label="Path"
        value={text}
        autoFocus
        keyboardType="visible-password"
        autoCapitalize="none"
        autoCorrect={false}
        onChangeText={setText}
      />
      {shown.map((folder) => (
        <ChoiceRow
          key={folder.path}
          plain
          label={folder.path}
          sub={entryCount(folder.entries)}
          selected={folder.path === current}
          onPress={() => setText(folder.path)}
        />
      ))}
    </Sheet>
  );
}
