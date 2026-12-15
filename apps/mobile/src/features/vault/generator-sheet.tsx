import { useState } from "react";
import { Button } from "../../components/button";
import { Sheet } from "../../components/sheet";
import { GeneratorPanel } from "./generator-panel";

type GeneratorSheetProps = {
  visible: boolean;
  onClose: () => void;
  onUse: (password: string) => void;
};

/** Generate password sheet (design 16), started from the saved generator settings. */
export function GeneratorSheet({
  visible,
  onClose,
  onUse,
}: GeneratorSheetProps) {
  const [sample, setSample] = useState("");

  return (
    <Sheet
      visible={visible}
      onClose={onClose}
      title="Generate password"
      actions={
        <Button
          variant="filled"
          label="Use"
          large
          grow
          disabled={!sample}
          onPress={() => {
            onUse(sample);
            onClose();
          }}
        />
      }
    >
      <GeneratorPanel visible={visible} onSample={setSample} />
    </Sheet>
  );
}
