import { ChoiceRow } from "../../components/choice-row";
import { Group } from "../../components/group";
import { Sheet } from "../../components/sheet";
import type { Option } from "./format";

type OptionSheetProps<T> = {
  visible: boolean;
  title: string;
  options: Option<T>[];
  value: T;
  onSelect: (value: T) => void;
  onClose: () => void;
};

/** Bottom sheet with radio choices; picking one applies it and closes the sheet. */
export function OptionSheet<T>({
  visible,
  title,
  options,
  value,
  onSelect,
  onClose,
}: OptionSheetProps<T>) {
  return (
    <Sheet visible={visible} onClose={onClose} title={title}>
      <Group>
        {options.map((option) => (
          <ChoiceRow
            key={option.label}
            plain
            label={option.label}
            selected={option.value === value}
            onPress={() => {
              onSelect(option.value);
              onClose();
            }}
          />
        ))}
      </Group>
    </Sheet>
  );
}
