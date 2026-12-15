import { StyleSheet, Text, View } from "react-native";
import { sans, type Theme, useStyles } from "../theme";

type AvatarProps = {
  /** Only the first letter is shown. */
  name: string;
  size?: number;
};

export function Avatar({ name, size = 40 }: AvatarProps) {
  const styles = useStyles(makeStyles);
  return (
    <View
      style={[
        styles.avatar,
        { width: size, height: size, borderRadius: size / 2 },
      ]}
    >
      <Text style={[styles.letter, { fontSize: size >= 40 ? 16 : 13 }]}>
        {name.charAt(0).toUpperCase()}
      </Text>
    </View>
  );
}

const makeStyles = ({ colors }: Theme) =>
  StyleSheet.create({
    avatar: {
      backgroundColor: colors.primary,
      alignItems: "center",
      justifyContent: "center",
    },
    letter: { ...sans(16, { weight: 700 }), color: colors.onPrimary },
  });
