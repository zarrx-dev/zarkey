import { useFocusEffect } from "expo-router";
import { useCallback, useMemo, useState } from "react";
import { BackHandler } from "react-native";
import type { ListItem } from "../../lib/vault-list";

export type Selection = {
  /** True from the first long-press until Close. */
  selecting: boolean;
  /** Keys of the picked rows. */
  picked: ReadonlySet<string>;
  /** Every row on the screen is picked. */
  allPicked: boolean;
  /** Start selecting with this row picked; a row already picked in a selection is toggled. */
  start: (key: string) => void;
  toggle: (key: string) => void;
  /** Pick every row, or none when all are picked already. */
  toggleAll: () => void;
  clear: () => void;
};

const none: ReadonlySet<string> = new Set();

/** Which rows of a vault list are picked for a bulk action. Group headers cannot be picked. */
export function useSelection(items: ListItem[]): Selection {
  const [picked, setPicked] = useState<ReadonlySet<string> | null>(null);

  const keys = useMemo(
    () =>
      items.filter((item) => item.type !== "header").map((item) => item.key),
    [items],
  );

  const start = useCallback((key: string) => {
    setPicked((current) => {
      const next = new Set(current ?? []);
      if (current === null) next.add(key);
      else if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }, []);

  const toggle = start;

  const clear = useCallback(() => setPicked(null), []);

  const allPicked =
    picked !== null && keys.length > 0 && keys.every((key) => picked.has(key));

  const toggleAll = useCallback(() => {
    setPicked((current) => {
      if (current === null) return current;
      return keys.every((key) => current.has(key)) ? new Set() : new Set(keys);
    });
  }, [keys]);

  const selecting = picked !== null;
  // Only while the screen is in front: the Move screen opens over a selection.
  useFocusEffect(
    useCallback(() => {
      if (!selecting) return;
      const subscription = BackHandler.addEventListener(
        "hardwareBackPress",
        () => {
          setPicked(null);
          return true;
        },
      );
      return () => subscription.remove();
    }, [selecting]),
  );

  return {
    selecting,
    picked: picked ?? none,
    allPicked,
    start,
    toggle,
    toggleAll,
    clear,
  };
}
