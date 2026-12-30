import type { ReactNode } from "react";
import { Modal, Pressable, StyleSheet, Text, View } from "react-native";
import { useSession } from "../lib/session";
import { useKeyboardHeight } from "../lib/use-keyboard-height";
import { sans, type Theme, textStyles, useStyles, useTheme } from "../theme";
import { Icon, type IconName } from "./icon";

type DialogProps = {
  visible: boolean;
  onClose: () => void;
  title: string;
  text?: string;
  /** Red icon above the title. */
  icon?: IconName;
  /** "primary" draws the icon teal, for good news. */
  iconTone?: "error" | "primary";
  /** Text buttons, right aligned. */
  actions?: ReactNode;
  /** One button under the other, each the full width. */
  stacked?: boolean;
  /** Between the text and the buttons, for a field. */
  children?: ReactNode;
  /** The dialog is on screen; a field can take the focus now. */
  onShow?: () => void;
};

/** Centred dialog over a scrim. */
export function Dialog({
  visible,
  onClose,
  title,
  text,
  icon,
  iconTone = "error",
  actions,
  stacked,
  children,
  onShow,
}: DialogProps) {
  const { colors, shadows } = useTheme();
  const styles = useStyles(makeStyles);
  const { noteActivity } = useSession();
  const keyboard = useKeyboardHeight();
  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      statusBarTranslucent
      navigationBarTranslucent
      onRequestClose={onClose}
      onShow={onShow}
    >
      {/* A Modal is its own window: its touches count as activity here. */}
      <View
        style={[styles.root, keyboard > 0 && { paddingBottom: keyboard + 24 }]}
        onTouchStart={noteActivity}
      >
        <Pressable
          accessibilityLabel="Close"
          onPress={onClose}
          style={[StyleSheet.absoluteFill, { backgroundColor: colors.scrim }]}
        />
        <View style={[styles.dialog, { boxShadow: shadows.dialog }]}>
          {icon ? (
            <View style={styles.icon}>
              <Icon
                name={icon}
                size={28}
                color={
                  iconTone === "primary" ? colors.primary : colors.errorText
                }
              />
            </View>
          ) : null}
          <Text accessibilityRole="header" style={styles.title}>
            {title}
          </Text>
          {text ? <Text style={styles.text}>{text}</Text> : null}
          {children}
          {actions ? (
            <View style={[styles.actions, stacked && styles.stacked]}>
              {actions}
            </View>
          ) : null}
        </View>
      </View>
    </Modal>
  );
}

const makeStyles = ({ colors, radii }: Theme) =>
  StyleSheet.create({
    root: {
      flex: 1,
      alignItems: "center",
      justifyContent: "center",
      padding: 24,
    },
    dialog: {
      width: "100%",
      maxWidth: 360,
      paddingTop: 24,
      paddingHorizontal: 24,
      paddingBottom: 16,
      borderRadius: radii.xxl,
      backgroundColor: colors.surfaceHigh,
    },
    icon: { alignItems: "center", marginBottom: 12 },
    title: {
      ...textStyles.dialogTitle,
      textAlign: "center",
      color: colors.onSurface,
    },
    text: {
      ...sans(15, { leading: 1.45 }),
      marginTop: 12,
      color: colors.onSurfaceVariant,
    },
    actions: {
      flexDirection: "row",
      justifyContent: "flex-end",
      gap: 8,
      marginTop: 20,
    },
    stacked: { flexDirection: "column", alignItems: "stretch", gap: 4 },
  });
