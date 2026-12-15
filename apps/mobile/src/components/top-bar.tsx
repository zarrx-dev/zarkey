import type { ReactNode } from "react";
import { StyleSheet, Text, View } from "react-native";
import { type Theme, textStyles, useStyles, useTheme } from "../theme";
import { Icon, type IconName } from "./icon";
import { IconButton } from "./icon-button";

type TopBarProps = {
  title?: string;
  /** Teal icon before the title. */
  icon?: IconName;
  /** Show a back button that calls this. */
  onBack?: () => void;
  /** Show a close button that calls this, for screens that open over the app. */
  onClose?: () => void;
  /** Trailing actions, usually IconButtons. */
  children?: ReactNode;
};

export function TopBar({
  title,
  icon,
  onBack,
  onClose,
  children,
}: TopBarProps) {
  const { colors } = useTheme();
  const styles = useStyles(makeStyles);
  return (
    <View style={[styles.bar, !onBack && !onClose && styles.barStart]}>
      {onBack ? <IconButton icon="back" label="Back" onPress={onBack} /> : null}
      {onClose ? (
        <IconButton icon="close" label="Close" onPress={onClose} />
      ) : null}
      {title ? (
        <View style={styles.title}>
          {icon ? <Icon name={icon} color={colors.primary} /> : null}
          <Text style={styles.titleText} numberOfLines={2}>
            {title}
          </Text>
        </View>
      ) : null}
      <View style={styles.end}>{children}</View>
    </View>
  );
}

const makeStyles = ({ colors }: Theme) =>
  StyleSheet.create({
    bar: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      minHeight: 56,
      paddingLeft: 8,
      paddingRight: 16,
    },
    barStart: { paddingLeft: 16 },
    title: {
      flexShrink: 1,
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
      paddingLeft: 8,
    },
    titleText: {
      ...textStyles.topBarTitle,
      color: colors.onSurface,
      flexShrink: 1,
    },
    end: {
      marginLeft: "auto",
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
    },
  });
