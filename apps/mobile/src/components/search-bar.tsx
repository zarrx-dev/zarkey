import { Animated, StyleSheet, TextInput } from "react-native";
import { useEntrance } from "../lib/motion";
import { useSession } from "../lib/session";
import { sans, type Theme, useStyles, useTheme } from "../theme";
import { IconButton } from "./icon-button";

type SearchBarProps = {
  placeholder?: string;
  value: string;
  onChangeText: (text: string) => void;
  onBack: () => void;
  /** Widen into place from the right edge, as when the search icon opens it. */
  grow?: boolean;
};

export function SearchBar({
  placeholder = "Search the vault",
  value,
  onChangeText,
  onBack,
  grow = false,
}: SearchBarProps) {
  const { colors } = useTheme();
  const styles = useStyles(makeStyles);
  const { noteActivity } = useSession();
  const t = useEntrance(200, { active: grow });

  return (
    <Animated.View
      style={[
        styles.bar,
        t && {
          opacity: t.interpolate({
            inputRange: [0, 1],
            outputRange: [0.3, 1],
          }),
          transform: [
            {
              scaleX: t.interpolate({
                inputRange: [0, 1],
                outputRange: [0.16, 1],
              }),
            },
          ],
        },
      ]}
    >
      <IconButton icon="back" label="Back" onPress={onBack} />
      <TextInput
        importantForAutofill="no"
        autoComplete="off"
        style={styles.input}
        value={value}
        onChangeText={(text) => {
          noteActivity();
          onChangeText(text);
        }}
        placeholder={placeholder}
        placeholderTextColor={colors.onSurfaceVariant}
        cursorColor={colors.primary}
        autoFocus
        autoCapitalize="none"
        autoCorrect={false}
        returnKeyType="search"
      />
      {value ? (
        <IconButton
          icon="close"
          label="Clear"
          onPress={() => onChangeText("")}
        />
      ) : null}
    </Animated.View>
  );
}

const makeStyles = ({ colors }: Theme) =>
  StyleSheet.create({
    bar: {
      flexDirection: "row",
      alignItems: "center",
      minHeight: 56,
      marginTop: 6,
      marginHorizontal: 16,
      paddingLeft: 4,
      paddingRight: 8,
      borderRadius: 28,
      backgroundColor: colors.surfaceHigh,
      overflow: "hidden",
      transformOrigin: "100% 50%",
    },
    input: {
      ...sans(16),
      flex: 1,
      color: colors.onSurface,
      paddingVertical: 0,
      minHeight: 48,
    },
  });
