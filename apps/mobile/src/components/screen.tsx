import type { ReactNode } from "react";
import { StyleSheet, View, type ViewStyle } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { type Theme, useStyles } from "../theme";

type ScreenProps = {
  children: ReactNode;
  /** Leave room under the status bar. On by default. */
  top?: boolean;
  /** Leave room above the gesture bar. Off by default. */
  bottom?: boolean;
  style?: ViewStyle;
  onTouchStart?: () => void;
};

/** Full-height surface that keeps content clear of the system bars. */
export function Screen({
  children,
  top = true,
  bottom = false,
  style,
  onTouchStart,
}: ScreenProps) {
  const insets = useSafeAreaInsets();
  const styles = useStyles(makeStyles);
  return (
    <View
      onTouchStart={onTouchStart}
      style={[
        styles.screen,
        {
          paddingTop: top ? insets.top : 0,
          paddingBottom: bottom ? insets.bottom : 0,
        },
        style,
      ]}
    >
      {children}
    </View>
  );
}

const makeStyles = ({ colors }: Theme) =>
  StyleSheet.create({
    screen: { flex: 1, backgroundColor: colors.surface },
  });
