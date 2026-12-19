import { type ReactNode, useEffect, useRef, useState } from "react";
import {
  Animated,
  Keyboard,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useBlockAutoOpen } from "../lib/auto-open-guard";
import { useSession } from "../lib/session";
import {
  contentMaxWidth,
  sans,
  type Theme,
  textStyles,
  useStyles,
  useTheme,
} from "../theme";

type SheetProps = {
  visible: boolean;
  onClose: () => void;
  /** What the hardware back button does, when it differs from tapping the scrim. */
  onBack?: () => void;
  title: string;
  sub?: string;
  children?: ReactNode;
  /** Buttons at the bottom, right aligned. */
  actions?: ReactNode;
};

/** Bottom sheet over a scrim. Tapping the scrim or going back closes it. */
export function Sheet({
  visible,
  onClose,
  onBack,
  title,
  sub,
  children,
  actions,
}: SheetProps) {
  const { colors, shadows } = useTheme();
  const styles = useStyles(makeStyles);
  const insets = useSafeAreaInsets();
  const { noteActivity } = useSession();
  const lift = useRef(new Animated.Value(48)).current;
  const { height: windowHeight } = useWindowDimensions();
  const [keyboard, setKeyboard] = useState(0);
  useBlockAutoOpen(visible);

  // Edge-to-edge Modals are not resized by the system, so the sheet sits on
  // top of the keyboard itself.
  useEffect(() => {
    const show = Keyboard.addListener("keyboardDidShow", (e) =>
      setKeyboard(e.endCoordinates.height),
    );
    const hide = Keyboard.addListener("keyboardDidHide", () => setKeyboard(0));
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);
  const lifted = keyboard > 0;

  useEffect(() => {
    if (!visible) return;
    lift.setValue(48);
    Animated.timing(lift, {
      toValue: 0,
      duration: 220,
      useNativeDriver: true,
    }).start();
  }, [visible, lift]);

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      statusBarTranslucent
      navigationBarTranslucent
      onRequestClose={onBack ?? onClose}
    >
      {/* A Modal is its own window: its touches count as activity here. */}
      <View
        style={[styles.root, { paddingBottom: keyboard }]}
        onTouchStart={noteActivity}
      >
        <Pressable
          accessibilityLabel="Close"
          onPress={onClose}
          style={[StyleSheet.absoluteFill, { backgroundColor: colors.scrim }]}
        />
        <Animated.View
          style={[
            styles.sheet,
            {
              boxShadow: shadows.sheet,
              paddingBottom: 24 + (lifted ? 0 : insets.bottom),
              maxHeight: windowHeight - keyboard - insets.top - 24,
              transform: [{ translateY: lift }],
            },
          ]}
        >
          <View style={styles.handle} />
          <Text accessibilityRole="header" style={styles.title}>
            {title}
          </Text>
          {sub ? <Text style={styles.sub}>{sub}</Text> : null}
          {children ? (
            <ScrollView
              style={styles.bodyScroll}
              contentContainerStyle={styles.body}
              keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator={false}
            >
              {children}
            </ScrollView>
          ) : null}
          {actions ? <View style={styles.actions}>{actions}</View> : null}
        </Animated.View>
      </View>
    </Modal>
  );
}

const makeStyles = ({ colors, radii }: Theme) =>
  StyleSheet.create({
    root: { flex: 1, justifyContent: "flex-end", alignItems: "center" },
    sheet: {
      width: "100%",
      maxWidth: contentMaxWidth,
      paddingHorizontal: 24,
      backgroundColor: colors.surfaceLow,
      borderTopLeftRadius: radii.xxl,
      borderTopRightRadius: radii.xxl,
    },
    handle: {
      width: 32,
      height: 4,
      borderRadius: 2,
      alignSelf: "center",
      marginTop: 14,
      marginBottom: 18,
      backgroundColor: colors.outline,
      opacity: 0.5,
    },
    title: { ...textStyles.sheetTitle, color: colors.onSurface },
    sub: {
      ...sans(14.5),
      marginTop: 4,
      color: colors.onSurfaceVariant,
    },
    bodyScroll: { flexGrow: 0, flexShrink: 1 },
    body: { marginTop: 16 },
    actions: {
      flexDirection: "row",
      justifyContent: "flex-end",
      gap: 8,
      marginTop: 18,
    },
  });
