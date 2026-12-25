import { ScrollView, StyleSheet, useWindowDimensions } from "react-native";
import { Group } from "../../components/group";
import { ListRow } from "../../components/list-row";
import { describeEntry } from "../../lib/entry-path";

export function nameOf(path: string): string {
  return path.split("/").at(-1) ?? path;
}

type AccountRowsProps = {
  paths: string[];
  tagged: string | null;
  faded?: Set<string>;
  highlight?: string;
  onPick: (path: string) => void;
};

/** The entries to pick from on a request. */
export function AccountRows({
  paths,
  tagged,
  faded,
  highlight,
  onPick,
}: AccountRowsProps) {
  const { height } = useWindowDimensions();
  if (paths.length === 0) return null;
  return (
    <ScrollView
      style={[styles.list, { maxHeight: height * 0.4 }]}
      keyboardShouldPersistTaps="handled"
    >
      <Group>
        {paths.map((path) => {
          const shown = describeEntry(path);
          const dim = faded?.has(path) ?? false;
          return (
            <ListRow
              key={path}
              title={nameOf(path)}
              sub={path}
              kind={shown.kind}
              letters={shown.letters}
              icon={{ path }}
              highlight={highlight}
              tag={path === tagged ? "Last used" : undefined}
              note={dim ? "No code" : undefined}
              faded={dim}
              onPress={dim ? undefined : () => onPick(path)}
            />
          );
        })}
      </Group>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  list: { marginTop: 14, flexGrow: 0 },
});
