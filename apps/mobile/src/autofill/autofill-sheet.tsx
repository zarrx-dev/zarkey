import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import {
  Animated,
  BackHandler,
  Keyboard,
  PanResponder,
  Pressable,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { IconButton } from "../components/icon-button";
import {
  contentMaxWidth,
  type Theme,
  textStyles,
  useStyles,
  useTheme,
} from "../theme";

type AutofillSheetProps = {
  title: string;
  /** Scrim tap, Close, Android back and a drag down all call this. */
  onClose: () => void;
  /** About 68% of the screen (the picker); otherwise as tall as the content (the passphrase). */
  tall?: boolean;
  children: ReactNode;
};

const TALL = 0.68;
const DISMISS_DRAG = 90;
const DISMISS_SPEED = 0.8;

/**
 * The autofill activity is see-through, so this is the whole overlay: a scrim over the app being
 * filled and a bottom sheet (design 2026-12-06-17, option A). It is not a Modal, because the
 * activity is already the layer above the other app.
 */
export function AutofillSheet({
  title,
  onClose,
  tall,
  children,
}: AutofillSheetProps) {
  const { colors, shadows } = useTheme();
  const styles = useStyles(makeStyles);
  const insets = useSafeAreaInsets();
  const { height: windowHeight } = useWindowDimensions();
  const [keyboard, setKeyboard] = useState(0);
  const lift = useRef(new Animated.Value(windowHeight)).current;
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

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

  useEffect(() => {
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      closeRef.current();
      return true;
    });
    return () => sub.remove();
  }, []);

  useEffect(() => {
    Animated.timing(lift, {
      toValue: 0,
      duration: 220,
      useNativeDriver: true,
    }).start();
  }, [lift]);

  const pan = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: (_e, g) => g.dy > 4,
        onPanResponderMove: (_e, g) => lift.setValue(Math.max(0, g.dy)),
        onPanResponderRelease: (_e, g) => {
          if (g.dy > DISMISS_DRAG || g.vy > DISMISS_SPEED) {
            closeRef.current();
            return;
          }
          Animated.timing(lift, {
            toValue: 0,
            duration: 160,
            useNativeDriver: true,
          }).start();
        },
        onPanResponderTerminate: () => {
          Animated.timing(lift, {
            toValue: 0,
            duration: 160,
            useNativeDriver: true,
          }).start();
        },
      }),
    [lift],
  );

  const maxHeight = windowHeight - keyboard - insets.top - 24;
  const height = tall ? Math.min(windowHeight * TALL, maxHeight) : undefined;

  return (
    <View style={[styles.root, { paddingBottom: keyboard }]}>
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
            height,
            maxHeight,
            paddingBottom: keyboard > 0 ? 0 : insets.bottom,
            transform: [{ translateY: lift }],
          },
        ]}
      >
        <View {...pan.panHandlers}>
          <View style={styles.handle} />
          <View style={styles.header}>
            <Text
              accessibilityRole="header"
              numberOfLines={2}
              style={styles.title}
            >
              {title}
            </Text>
            <IconButton icon="close" label="Close" onPress={onClose} />
          </View>
        </View>
        <View style={tall ? styles.bodyFill : styles.body}>{children}</View>
      </Animated.View>
    </View>
  );
}

const makeStyles = ({ colors, radii }: Theme) =>
  StyleSheet.create({
    root: { flex: 1, justifyContent: "flex-end", alignItems: "center" },
    sheet: {
      width: "100%",
      maxWidth: contentMaxWidth,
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
      marginBottom: 6,
      backgroundColor: colors.outline,
      opacity: 0.5,
    },
    header: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      paddingLeft: 24,
      paddingRight: 8,
    },
    title: {
      ...textStyles.sheetTitle,
      flex: 1,
      color: colors.onSurface,
    },
    body: { paddingBottom: 16 },
    bodyFill: { flex: 1 },
  });
