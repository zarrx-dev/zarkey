import { CameraView, useCameraPermissions } from "expo-camera";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { Animated, Easing, Modal, StyleSheet, View } from "react-native";
import Svg, { Path } from "react-native-svg";
import { Button } from "../../components/button";
import { EmptyState } from "../../components/empty-state";
import { Icon } from "../../components/icon";
import { Screen } from "../../components/screen";
import { Snackbar } from "../../components/snackbar";
import { TopBar } from "../../components/top-bar";
import { useReduceMotion } from "../../lib/reduce-motion";
import { useSession } from "../../lib/session";
import { type Theme, useStyles, useTheme } from "../../theme";

type QrScannerProps = {
  visible: boolean;
  onClose: () => void;
  /**
   * Called with the text of every code read, until it accepts one. Returns
   * false to ignore the code, true to accept it and move on at once, or a
   * function to accept it and run that function once the read animation ends.
   */
  onCode: (text: string) => boolean | (() => void);
  /** Title of the top bar. */
  title?: string;
  /** With onManual, shows the two extra buttons under the camera. */
  onPaste?: () => void;
  onManual?: () => void;
  /** A bar pinned over the bottom of the camera, for example a running count. */
  bar?: ReactNode;
  /** Message shown in a snackbar over the scanner. */
  message?: string | null;
  onMessageDismiss?: () => void;
};

/** Full-screen camera that reads QR codes, for the one-time code field. */
export function QrScanner({
  visible,
  onClose,
  onCode,
  title = "Scan a QR code",
  onPaste,
  onManual,
  bar,
  message,
  onMessageDismiss,
}: QrScannerProps) {
  const styles = useStyles(makeStyles);
  const { colors, radii } = useTheme();
  const { noteActivity } = useSession();
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [permission, requestPermission] = useCameraPermissions();
  const handled = useRef(false);
  const reduceMotion = useReduceMotion();
  const [reading, setReading] = useState(false);
  const breathe = useRef(new Animated.Value(0)).current;
  const close = useRef(new Animated.Value(1)).current;
  const badge = useRef(new Animated.Value(0)).current;
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const ready = visible && !!permission?.granted && size.width > 0;

  // The corners breathe while the scanner waits for a code.
  useEffect(() => {
    if (!ready || reading || reduceMotion) return;
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(breathe, {
          toValue: 1,
          duration: BREATHE_MS / 2,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: true,
        }),
        Animated.timing(breathe, {
          toValue: 0,
          duration: BREATHE_MS / 2,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: true,
        }),
      ]),
    );
    loop.start();
    return () => {
      loop.stop();
      breathe.setValue(0);
    };
  }, [ready, reading, reduceMotion, breathe]);

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );

  const reset = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    handled.current = false;
    close.setValue(1);
    badge.setValue(0);
    setReading(false);
  };

  // Plays the read animation, then runs the caller's move-on step.
  const finish = (next: () => void) => {
    setReading(true);
    if (reduceMotion) {
      badge.setValue(1);
      timer.current = setTimeout(next, REDUCED_DONE_MS);
      return;
    }
    Animated.timing(close, {
      toValue: CLOSE_SCALE,
      duration: CLOSE_MS,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    }).start();
    Animated.timing(badge, {
      toValue: 1,
      duration: BADGE_MS,
      delay: BADGE_DELAY_MS,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    }).start();
    timer.current = setTimeout(next, DONE_MS);
  };

  const actions =
    onPaste && onManual ? (
      <View style={styles.actions}>
        <Button
          variant="tonal"
          icon="link"
          label="Paste a link"
          grow
          onPress={onPaste}
        />
        <Button
          variant="tonal"
          icon="edit"
          label="Enter manually"
          grow
          onPress={onManual}
        />
      </View>
    ) : null;

  const cornerScale = Animated.multiply(
    breathe.interpolate({
      inputRange: [0, 1],
      outputRange: [1, BREATHE_SCALE],
    }),
    close,
  );
  const cornerOpacity = breathe.interpolate({
    inputRange: [0, 1],
    outputRange: [1, BREATHE_OPACITY],
  });
  const badgeScale = badge.interpolate({
    inputRange: [0, 1],
    outputRange: [BADGE_FROM, 1],
  });

  return (
    <Modal
      visible={visible}
      animationType="slide"
      statusBarTranslucent
      navigationBarTranslucent
      onRequestClose={onClose}
      onShow={reset}
    >
      <Screen onTouchStart={noteActivity}>
        <TopBar title={title} onClose={onClose} />
        {permission?.granted ? (
          <View
            style={styles.camera}
            onLayout={(e) => setSize(e.nativeEvent.layout)}
          >
            <CameraView
              style={StyleSheet.absoluteFill}
              facing="back"
              barcodeScannerSettings={{ barcodeTypes: ["qr"] }}
              onBarcodeScanned={({ data }) => {
                if (handled.current) return;
                const result = onCode(data);
                if (!result) return;
                handled.current = true;
                if (typeof result === "function") finish(result);
              }}
            />
            {size.width > 0 ? (
              <ScanWindow
                width={size.width}
                height={size.height}
                radius={radii.xl}
                color={colors.primary}
                cornerStyle={{
                  opacity: cornerOpacity,
                  transform: [{ scale: cornerScale }],
                }}
              />
            ) : null}
            {size.width > 0 ? (
              <Animated.View
                pointerEvents="none"
                style={[
                  styles.badge,
                  {
                    opacity: badge,
                    transform: [{ scale: badgeScale }],
                  },
                ]}
              >
                <Icon name="check" size={40} color={colors.onPrimary} />
              </Animated.View>
            ) : null}
            {actions ? <View style={styles.over}>{actions}</View> : null}
            {bar ? <View style={styles.over}>{bar}</View> : null}
          </View>
        ) : (
          <>
            <EmptyState title="Camera access is off" kind="key">
              <Button
                variant="filled"
                icon="camera"
                label="Allow camera"
                large
                full
                onPress={() => void requestPermission()}
              />
            </EmptyState>
            {actions}
          </>
        )}
        {message !== undefined ? (
          <Snackbar
            visible={!!message}
            text={message ?? ""}
            icon="alert"
            offset={actions || bar ? ACTIONS_OFFSET : 0}
            onDismiss={onMessageDismiss}
          />
        ) : null}
      </Screen>
    </Modal>
  );
}

const ACTIONS_OFFSET = 80;
const WINDOW_SHARE = 0.76;
const CORNER_SHARE = 0.22;
const CORNER_THICKNESS = 4;
const SHADE = "rgba(0,0,0,0.55)";
const BREATHE_MS = 1800;
const BREATHE_SCALE = 0.94;
const BREATHE_OPACITY = 0.75;
const CLOSE_SCALE = 0.72;
const CLOSE_MS = 350;
const BADGE_MS = 250;
const BADGE_DELAY_MS = 200;
const BADGE_FROM = 0.6;
const BADGE_SIZE = 72;
const DONE_MS = 600;
const REDUCED_DONE_MS = 300;

type ScanWindowProps = {
  width: number;
  height: number;
  radius: number;
  color: string;
  cornerStyle: {
    opacity: Animated.AnimatedInterpolation<number>;
    transform: [{ scale: Animated.AnimatedMultiplication }];
  };
};

/** Darkens the camera outside a centred square window and draws animated corner marks on it. */
function ScanWindow({
  width,
  height,
  radius,
  color,
  cornerStyle,
}: ScanWindowProps) {
  const side = width * WINDOW_SHARE;
  const x = (width - side) / 2;
  const y = (height - side) / 2;
  const r = Math.min(radius, side / 2);
  const shade =
    `M0 0H${width}V${height}H0Z ` +
    `M${x + r} ${y}H${x + side - r}A${r} ${r} 0 0 1 ${x + side} ${y + r}` +
    `V${y + side - r}A${r} ${r} 0 0 1 ${x + side - r} ${y + side}` +
    `H${x + r}A${r} ${r} 0 0 1 ${x} ${y + side - r}` +
    `V${y + r}A${r} ${r} 0 0 1 ${x + r} ${y}Z`;

  // Strokes are centred on their path, so the marks sit half a stroke inside the window.
  const half = CORNER_THICKNESS / 2;
  const left = x + half;
  const top = y + half;
  const right = x + side - half;
  const bottom = y + side - half;
  const cr = Math.max(r - half, 0);
  const arm = side * CORNER_SHARE;
  const corners =
    `M${left} ${top + arm}V${top + cr}A${cr} ${cr} 0 0 1 ${left + cr} ${top}H${left + arm} ` +
    `M${right - arm} ${top}H${right - cr}A${cr} ${cr} 0 0 1 ${right} ${top + cr}V${top + arm} ` +
    `M${right} ${bottom - arm}V${bottom - cr}A${cr} ${cr} 0 0 1 ${right - cr} ${bottom}H${right - arm} ` +
    `M${left + arm} ${bottom}H${left + cr}A${cr} ${cr} 0 0 1 ${left} ${bottom - cr}V${bottom - arm}`;

  return (
    <>
      <Svg
        width={width}
        height={height}
        style={StyleSheet.absoluteFill}
        pointerEvents="none"
      >
        <Path d={shade} fill={SHADE} fillRule="evenodd" />
      </Svg>
      <Animated.View
        pointerEvents="none"
        style={[StyleSheet.absoluteFill, cornerStyle]}
      >
        <Svg width={width} height={height}>
          <Path
            d={corners}
            fill="none"
            stroke={color}
            strokeWidth={CORNER_THICKNESS}
            strokeLinecap="butt"
          />
        </Svg>
      </Animated.View>
    </>
  );
}

const makeStyles = ({ colors }: Theme) =>
  StyleSheet.create({
    actions: {
      flexDirection: "row",
      gap: 12,
      paddingHorizontal: 16,
      paddingVertical: 16,
    },
    over: { position: "absolute", left: 0, right: 0, bottom: 0 },
    badge: {
      position: "absolute",
      top: "50%",
      left: "50%",
      width: BADGE_SIZE,
      height: BADGE_SIZE,
      marginTop: -BADGE_SIZE / 2,
      marginLeft: -BADGE_SIZE / 2,
      borderRadius: BADGE_SIZE / 2,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: colors.primary,
    },
    camera: {
      flex: 1,
      overflow: "hidden",
      backgroundColor: colors.inverseSurface,
    },
  });
