import { Fragment, useRef } from "react";
import {
  Pressable,
  ScrollView,
  type ScrollViewInstance,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { sans, type Theme, useStyles, useTheme } from "../theme";
import { Icon } from "./icon";

type BreadcrumbProps = {
  /** The folder on the screen, "" at the top. */
  path: string;
  /** Opens a folder above, "" for the top; leave out to show the path only. */
  onPress?: (path: string) => void;
};

/** Vault > Work > Clients. Scrolls sideways and starts at its end. */
export function Breadcrumb({ path, onPress }: BreadcrumbProps) {
  const { colors } = useTheme();
  const styles = useStyles(makeStyles);
  const scroll = useRef<ScrollViewInstance>(null);
  const names = path.split("/").filter(Boolean);
  const parts = [
    { name: "Vault", path: "" },
    ...names.map((name, i) => ({
      name,
      path: names.slice(0, i + 1).join("/"),
    })),
  ];
  return (
    <ScrollView
      ref={scroll}
      horizontal
      showsHorizontalScrollIndicator={false}
      style={styles.scroll}
      contentContainerStyle={styles.content}
      onContentSizeChange={() =>
        scroll.current?.scrollToEnd({ animated: false })
      }
    >
      {parts.map((part, i) =>
        i === parts.length - 1 ? (
          <View key={part.path} style={[styles.part, i === 0 && styles.first]}>
            <Text style={[styles.text, styles.last]} numberOfLines={1}>
              {part.name}
            </Text>
          </View>
        ) : (
          <Fragment key={part.path}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={part.name}
              disabled={!onPress}
              onPress={() => onPress?.(part.path)}
              android_ripple={{ color: colors.ripple }}
              style={[styles.part, i === 0 && styles.first]}
            >
              <Text style={styles.text} numberOfLines={1}>
                {part.name}
              </Text>
            </Pressable>
            <View style={styles.separator}>
              <Icon name="chevron" size={16} color={colors.onSurfaceVariant} />
            </View>
          </Fragment>
        ),
      )}
    </ScrollView>
  );
}

const makeStyles = ({ colors, radii }: Theme) =>
  StyleSheet.create({
    scroll: { flexGrow: 0 },
    content: { alignItems: "center", paddingHorizontal: 24 },
    part: {
      minHeight: 44,
      minWidth: 44,
      paddingHorizontal: 6,
      alignItems: "center",
      justifyContent: "center",
      borderRadius: radii.sm,
    },
    first: { paddingLeft: 0, alignItems: "flex-start" },
    text: {
      ...sans(14, { weight: 500 }),
      color: colors.onSurfaceVariant,
    },
    last: { ...sans(14, { weight: 600 }), color: colors.onSurface },
    separator: { opacity: 0.6 },
  });
