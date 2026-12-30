import { useEffect, useRef, useState } from "react";
import type { TextInputInstance } from "react-native";
import { Button } from "../../components/button";
import { Dialog } from "../../components/dialog";
import { TextField } from "../../components/text-field";
import { useBlockAutoOpen } from "../../lib/auto-open-guard";
import { normalizeEntryPath } from "../../lib/entry-path";
import { folderNameError } from "../../lib/folder-name";
import { checkFolderName } from "../../lib/move-plan";
import { type MoveRecord, useVault } from "../../lib/vault";
import { setMoveNotice } from "./move-notice";

type FolderNameDialogProps = {
  visible: boolean;
  onClose: () => void;
  /** Make a folder inside this one, "" at the top. */
  parent?: string;
  /** Rename this folder instead. */
  folder?: string;
  onCreated?: (path: string) => void;
  onRenamed?: (target: string, record: MoveRecord) => void;
};

/** The name field of New folder and Rename folder. */
export function FolderNameDialog({
  visible,
  onClose,
  parent = "",
  folder,
  onCreated,
  onRenamed,
}: FolderNameDialogProps) {
  const vault = useVault();
  const input = useRef<TextInputInstance>(null);
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const working = useRef(false);
  const renaming = folder !== undefined;
  useBlockAutoOpen(visible);

  // biome-ignore lint/correctness/useExhaustiveDependencies: filled when it opens
  useEffect(() => {
    if (!visible) return;
    setName(folder?.slice(folder.lastIndexOf("/") + 1) ?? "");
    setError("");
  }, [visible]);

  const disabled = busy || !name.trim();

  const confirm = async () => {
    if (disabled || working.current) return;
    if (folder === undefined) {
      const problem = checkFolderName(
        parent,
        name,
        vault.entries.map((entry) => entry.path),
        vault.localFolders,
      );
      if (problem) {
        setError(folderNameError(problem));
        return;
      }
      const path = normalizeEntryPath(`${parent}/${name}`);
      vault.createFolder(path);
      onClose();
      onCreated?.(path);
      return;
    }
    working.current = true;
    setBusy(true);
    const result = await vault.renameFolder(folder, name);
    working.current = false;
    setBusy(false);
    if (result.ok) {
      onClose();
      onRenamed?.(result.target, result.record);
    } else if (result.reason === "same") {
      onClose();
    } else if (result.reason === "failed") {
      onClose();
      setMoveNotice({ text: "Could not rename", alert: true });
    } else {
      setError(folderNameError(result.reason));
    }
  };

  return (
    <Dialog
      visible={visible}
      onClose={onClose}
      title={renaming ? "Rename folder" : "New folder"}
      // A field in a Modal gets the keyboard only once the Modal is on screen.
      onShow={() => setTimeout(() => input.current?.focus(), 100)}
      actions={
        <>
          <Button variant="text" label="Cancel" onPress={onClose} />
          <Button
            variant="filled"
            label={renaming ? "Rename" : "Create"}
            disabled={disabled}
            onPress={() => void confirm()}
          />
        </>
      }
    >
      <TextField
        ref={input}
        label="Name"
        value={name}
        error={error || undefined}
        // Keeps the keyboard from learning or changing the name.
        keyboardType="visible-password"
        autoCapitalize="none"
        autoCorrect={false}
        selectTextOnFocus
        returnKeyType="done"
        submitBehavior="submit"
        onSubmitEditing={() => void confirm()}
        onChangeText={(text) => {
          setName(text);
          setError("");
        }}
      />
    </Dialog>
  );
}
