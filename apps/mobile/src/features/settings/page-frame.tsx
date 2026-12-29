import { useRouter } from "expo-router";
import { createContext, type ReactNode, useContext } from "react";
import { ScrollView, StyleSheet, View } from "react-native";
import { Screen } from "../../components/screen";
import { TopBar } from "../../components/top-bar";
import { contentMaxWidth, gap } from "../../theme";

/** Tells Body whether its frame centres the page. */
const CenteredContext = createContext(false);

type PageFrameProps = {
  title: string;
  children: ReactNode;
  /** Buttons pinned under the scrolling content. */
  actions?: ReactNode;
  onBack?: () => void;
  /** Fill the page with a centred block instead of scrolling a list. */
  centered?: boolean;
  /** Snackbars, sheets and dialogs drawn over the page. */
  overlay?: ReactNode;
  /** Off when the children scroll themselves, as a virtualized list does. */
  scroll?: boolean;
};

/** Back bar, scrolling body and pinned buttons, as in the settings sub-screens. */
export function PageFrame({
  title,
  children,
  actions,
  onBack,
  centered,
  overlay,
  scroll = true,
}: PageFrameProps) {
  const router = useRouter();
  return (
    <Screen bottom>
      <TopBar title={title} onBack={onBack ?? (() => router.back())} />
      {scroll ? (
        <ScrollView
          contentContainerStyle={[styles.content, centered && styles.centered]}
          keyboardShouldPersistTaps="handled"
        >
          <CenteredContext.Provider value={!!centered}>
            {children}
          </CenteredContext.Provider>
        </ScrollView>
      ) : (
        children
      )}
      {actions ? <View style={styles.actions}>{actions}</View> : null}
      {overlay}
    </Screen>
  );
}

type BodyProps = { children: ReactNode };

/** Side padding for groups and cards; section labels sit outside it. */
export function Body({ children }: BodyProps) {
  const centered = useContext(CenteredContext);
  return (
    <View style={[styles.body, centered && styles.bodyCentered]}>
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  content: {
    flexGrow: 1,
    paddingBottom: gap.g4,
    width: "100%",
    maxWidth: contentMaxWidth,
    alignSelf: "center",
  },
  centered: { justifyContent: "center" },
  body: { flexGrow: 1, paddingHorizontal: gap.g4 },
  // A centred page keeps its block at its own height so the frame can centre it.
  bodyCentered: { flexGrow: 0 },
  actions: {
    gap: gap.g3,
    paddingHorizontal: gap.g4,
    paddingTop: gap.g2,
    paddingBottom: gap.g4,
    width: "100%",
    maxWidth: contentMaxWidth,
    alignSelf: "center",
  },
});
