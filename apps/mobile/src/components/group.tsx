import { Children, createContext, type ReactNode, useContext } from "react";
import { StyleSheet, View, type ViewStyle } from "react-native";
import { gap, radii } from "../theme";

export type GroupPosition = "first" | "middle" | "last" | "only";

const PositionContext = createContext<GroupPosition>("only");

/** Where the current row sits in its Group, for the rounded ends. */
export function useGroupPosition(): GroupPosition {
  return useContext(PositionContext);
}

/** Large radius on the outer ends of a group, small between rows. */
export function groupRadius(position: GroupPosition): ViewStyle {
  const top = position === "first" || position === "only";
  const bottom = position === "last" || position === "only";
  return {
    borderTopLeftRadius: top ? radii.xl : radii.xs,
    borderTopRightRadius: top ? radii.xl : radii.xs,
    borderBottomLeftRadius: bottom ? radii.xl : radii.xs,
    borderBottomRightRadius: bottom ? radii.xl : radii.xs,
  };
}

type GroupProps = {
  children: ReactNode;
  style?: ViewStyle;
};

/** One row of a virtualized list drawn like a Group row. */
export function GroupItem({
  index,
  count,
  children,
}: {
  index: number;
  count: number;
  children: ReactNode;
}) {
  const position: GroupPosition =
    count === 1
      ? "only"
      : index === 0
        ? "first"
        : index === count - 1
          ? "last"
          : "middle";
  return (
    <PositionContext.Provider value={position}>
      <View
        style={
          position === "last" || position === "only" ? undefined : styles.seam
        }
      >
        {children}
      </View>
    </PositionContext.Provider>
  );
}

/** Rows joined into one rounded block with a 2 px seam. */
export function Group({ children, style }: GroupProps) {
  const items = Children.toArray(children);
  return (
    <View style={[styles.group, style]}>
      {items.map((child, index) => {
        const position: GroupPosition =
          items.length === 1
            ? "only"
            : index === 0
              ? "first"
              : index === items.length - 1
                ? "last"
                : "middle";
        const key =
          typeof child === "object" && "key" in child && child.key !== null
            ? child.key
            : index;
        return (
          <PositionContext.Provider key={key} value={position}>
            <View
              style={
                position === "last" || position === "only"
                  ? undefined
                  : styles.seam
              }
            >
              {child}
            </View>
          </PositionContext.Provider>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  group: { marginTop: gap.g3 },
  seam: { marginBottom: 2 },
});
