import { type Ref, useState } from "react";
import {
  StyleSheet,
  Text,
  TextInput,
  type TextInputInstance,
  type TextInputProps,
  View,
} from "react-native";
import { useSession } from "../lib/session";
import { mono, sans, type Theme, useStyles, useTheme } from "../theme";
import { Icon, type IconName } from "./icon";
import { IconButton } from "./icon-button";

type TextFieldProps = Omit<TextInputProps, "style" | "placeholderTextColor"> & {
  label: string;
  /** The input itself, to focus it from outside. */
  ref?: Ref<TextInputInstance>;
  error?: string;
  /** Use the mono font for keys, hosts and codes. */
  mono?: boolean;
  /** Leading icon. */
  icon?: IconName;
  /** Trailing icon button, such as show or hide; a list shows several side by side. */
  trailing?: TrailingAction | TrailingAction[];
  /** A multiline box grows to show every line instead of scrolling. */
  grow?: boolean;
};

type TrailingAction = { icon: IconName; label: string; onPress: () => void };

/** Filled text field with the label inside, as in the setup screens. */
export function TextField({
  label,
  error,
  mono: monoValue,
  icon,
  trailing,
  secureTextEntry,
  multiline,
  grow,
  onFocus,
  onBlur,
  onChangeText,
  ...input
}: TextFieldProps) {
  const { colors } = useTheme();
  const { noteActivity } = useSession();
  const styles = useStyles(makeStyles);
  const [focused, setFocused] = useState(false);

  return (
    <View style={styles.wrap}>
      <View
        style={[
          styles.field,
          focused && styles.focus,
          error ? styles.error : null,
        ]}
      >
        {icon ? <Icon name={icon} color={colors.onSurfaceVariant} /> : null}
        <View style={styles.text}>
          <Text style={[styles.label, error ? styles.labelError : null]}>
            {label}
          </Text>
          <TextInput
            importantForAutofill="no"
            autoComplete="off"
            returnKeyType={multiline ? undefined : "send"}
            {...input}
            accessibilityLabel={label}
            secureTextEntry={secureTextEntry}
            multiline={multiline}
            placeholderTextColor={colors.onSurfaceVariant}
            cursorColor={colors.primary}
            selectionColor={colors.primaryContainer}
            onChangeText={(text) => {
              noteActivity();
              onChangeText?.(text);
            }}
            onFocus={(event) => {
              setFocused(true);
              onFocus?.(event);
            }}
            onBlur={(event) => {
              setFocused(false);
              onBlur?.(event);
            }}
            style={[
              styles.input,
              monoValue && styles.mono,
              secureTextEntry && styles.mask,
              multiline && styles.multi,
              multiline && !grow && styles.capped,
            ]}
          />
        </View>
        {(Array.isArray(trailing) ? trailing : trailing ? [trailing] : []).map(
          (action) => (
            <IconButton
              key={action.label}
              icon={action.icon}
              label={action.label}
              onPress={action.onPress}
            />
          ),
        )}
      </View>
      {error ? <Text style={styles.errorText}>{error}</Text> : null}
    </View>
  );
}

const makeStyles = ({ colors, radii }: Theme) =>
  StyleSheet.create({
    wrap: { marginTop: 14 },
    field: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      minHeight: 64,
      paddingVertical: 8,
      paddingHorizontal: 16,
      borderRadius: radii.lg,
      borderWidth: 2,
      borderColor: colors.transparent,
      backgroundColor: colors.surfaceHigh,
    },
    focus: { borderColor: colors.primary },
    error: { borderColor: colors.error },
    text: { flex: 1, minWidth: 0 },
    label: { ...sans(12.5, { weight: 500 }), color: colors.onSurfaceVariant },
    labelError: { color: colors.errorText },
    input: {
      ...sans(16.5, { leading: 1.3 }),
      color: colors.onSurface,
      paddingVertical: 0,
      marginTop: 1,
      minHeight: 24,
    },
    mono: mono(14.5),
    mask: { letterSpacing: 0.16 * 20, fontSize: 20 },
    multi: { textAlignVertical: "top" },
    capped: { maxHeight: 130 },
    errorText: {
      ...sans(13.5, { weight: 500 }),
      marginTop: 6,
      marginHorizontal: 16,
      color: colors.errorText,
    },
  });
