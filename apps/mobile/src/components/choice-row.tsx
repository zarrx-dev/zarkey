import { StyleSheet, Text, View } from "react-native";
import { sans, type Theme, useStyles, useTheme } from "../theme";
import { Avatar } from "./avatar";
import { Icon } from "./icon";
import { RowBase } from "./row-base";

type ChoiceRowProps = {
  label: string;
  sub?: string;
  selected?: boolean;
  /** Leave out the initial avatar. */
  plain?: boolean;
  onPress?: () => void;
};

/** Radio row for pickers inside a Sheet. */
export function ChoiceRow({
  label,
  sub,
  selected,
  plain,
  onPress,
}: ChoiceRowProps) {
  const { colors } = useTheme();
  const styles = useStyles(makeStyles);
  const fg = selected ? colors.onPrimaryContainer : colors.onSurface;
  return (
    <RowBase
      minHeight={72}
      onPress={onPress}
      background={selected ? colors.primaryContainer : undefined}
      accessibilityRole="radio"
      accessibilityLabel={label}
      accessibilityState={{ checked: !!selected }}
    >
      {plain ? null : <Avatar name={label} />}
      <View style={styles.text}>
        <Text style={[styles.title, { color: fg }]}>{label}</Text>
        {sub ? (
          <Text
            style={[
              styles.sub,
              {
                color: selected
                  ? colors.onPrimaryContainer
                  : colors.onSurfaceVariant,
              },
            ]}
          >
            {sub}
          </Text>
        ) : null}
      </View>
      <Radio selected={!!selected} />
    </RowBase>
  );
}

/** The circle at the end of a choice: empty, or filled with a check. */
export function Radio({ selected }: { selected: boolean }) {
  const { colors } = useTheme();
  const styles = useStyles(makeStyles);
  return (
    <View style={[styles.radio, selected && styles.radioOn]}>
      {selected ? (
        <Icon
          name="check"
          size={16}
          strokeWidth={2.6}
          color={colors.onPrimary}
        />
      ) : null}
    </View>
  );
}

const makeStyles = ({ colors }: Theme) =>
  StyleSheet.create({
    text: { flex: 1, minWidth: 0 },
    title: sans(16, { weight: 500, leading: 1.25 }),
    sub: { ...sans(13.5, { leading: 1.25 }), marginTop: 1 },
    radio: {
      width: 24,
      height: 24,
      borderRadius: 12,
      borderWidth: 2,
      borderColor: colors.outline,
      alignItems: "center",
      justifyContent: "center",
    },
    radioOn: { backgroundColor: colors.primary, borderColor: colors.primary },
  });
