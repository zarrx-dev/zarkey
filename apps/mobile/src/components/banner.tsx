import type { ReactNode } from "react";
import { StyleSheet, Text, View } from "react-native";
import { sans, type Theme, useStyles, useTheme } from "../theme";
import { Icon, type IconName } from "./icon";

type BannerProps = {
  title: string;
  text?: string;
  icon?: IconName;
  tone?: "default" | "error";
  /** Text buttons, right aligned. */
  children?: ReactNode;
  /** One line: the title and its button side by side, no text. */
  compact?: boolean;
};

export function Banner({
  title,
  text,
  icon = "sync",
  tone = "default",
  children,
  compact,
}: BannerProps) {
  const { colors } = useTheme();
  const styles = useStyles(makeStyles);
  const error = tone === "error";
  const fg = error ? colors.onErrorContainer : colors.onSecondaryContainer;
  if (compact) {
    return (
      <View
        style={[styles.banner, error && styles.bannerError, styles.compact]}
      >
        <Icon name={icon} color={error ? colors.errorText : fg} />
        <Text style={[styles.title, styles.body, { color: fg }]}>{title}</Text>
        {children}
      </View>
    );
  }
  return (
    <View style={[styles.banner, error && styles.bannerError]}>
      <View style={styles.main}>
        <View style={styles.icon}>
          <Icon name={icon} color={error ? colors.errorText : fg} />
        </View>
        <View style={styles.body}>
          <Text style={[styles.title, { color: fg }]}>{title}</Text>
          {text ? (
            <Text style={[styles.text, { color: fg }]}>{text}</Text>
          ) : null}
        </View>
      </View>
      {children ? <View style={styles.actions}>{children}</View> : null}
    </View>
  );
}

const makeStyles = ({ colors, radii }: Theme) =>
  StyleSheet.create({
    banner: {
      marginTop: 10,
      paddingTop: 14,
      paddingHorizontal: 16,
      paddingBottom: 8,
      borderRadius: radii.xl,
      backgroundColor: colors.secondaryContainer,
    },
    bannerError: { backgroundColor: colors.errorContainer },
    compact: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      paddingTop: 6,
      paddingBottom: 6,
      paddingLeft: 16,
      paddingRight: 8,
    },
    main: { flexDirection: "row", gap: 12, alignItems: "flex-start" },
    icon: { marginTop: 1 },
    body: { flex: 1 },
    title: sans(15.5, { weight: 600, leading: 1.3 }),
    text: { ...sans(14, { leading: 1.4 }), marginTop: 2 },
    actions: {
      flexDirection: "row",
      justifyContent: "flex-end",
      gap: 4,
      marginTop: 4,
    },
  });
