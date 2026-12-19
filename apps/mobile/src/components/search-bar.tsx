import { Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { useSession } from "../lib/session";
import { sans, type Theme, useStyles, useTheme } from "../theme";
import { Icon } from "./icon";
import { IconButton } from "./icon-button";

type SearchBarProps = {
  placeholder?: string;
  /** Resting state: tap to start searching. */
  onPress?: () => void;
  /** Active state: set all three. */
  value?: string;
  onChangeText?: (text: string) => void;
  onBack?: () => void;
};

export function SearchBar({
  placeholder = "Search the vault",
  onPress,
  value,
  onChangeText,
  onBack,
}: SearchBarProps) {
  const { colors } = useTheme();
  const styles = useStyles(makeStyles);
  const { noteActivity } = useSession();

  if (onChangeText) {
    return (
      <View style={[styles.bar, styles.active]}>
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
      </View>
    );
  }

  return (
    <Pressable
      accessibilityRole="search"
      accessibilityLabel={placeholder}
      onPress={onPress}
      android_ripple={{ color: colors.ripple }}
      style={styles.bar}
    >
      <Icon name="search" color={colors.onSurfaceVariant} />
      <Text style={styles.placeholder}>{placeholder}</Text>
    </Pressable>
  );
}

const makeStyles = ({ colors }: Theme) =>
  StyleSheet.create({
    bar: {
      flexDirection: "row",
      alignItems: "center",
      gap: 14,
      minHeight: 56,
      marginTop: 6,
      marginHorizontal: 16,
      paddingHorizontal: 20,
      borderRadius: 28,
      backgroundColor: colors.surfaceHigh,
      overflow: "hidden",
    },
    active: { paddingLeft: 4, paddingRight: 8, gap: 0 },
    placeholder: { ...sans(16), color: colors.onSurfaceVariant },
    input: {
      ...sans(16),
      flex: 1,
      color: colors.onSurface,
      paddingVertical: 0,
      minHeight: 48,
    },
  });
