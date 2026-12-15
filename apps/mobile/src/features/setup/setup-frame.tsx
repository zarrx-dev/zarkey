import { useRouter } from "expo-router";
import type { ReactNode } from "react";
import { ScrollView, StyleSheet, View } from "react-native";
import type { IconName } from "../../components/icon";
import { Screen } from "../../components/screen";
import { StepHead } from "../../components/step-head";
import { TopBar } from "../../components/top-bar";
import { contentMaxWidth, gap } from "../../theme";

type SetupFrameProps = {
  title?: string;
  children: ReactNode;
  /** Buttons pinned under the scrolling content. */
  actions?: ReactNode;
  /** Back button handler; false hides the button. Defaults to going back. */
  onBack?: (() => void) | false;
  /** Centre the content in the free space. */
  centered?: boolean;
  /** Centred step header (icon circle and title) in place of the large heading; content is centred. */
  step?: { icon: IconName; title: string };
  /** Dialogs and snackbars drawn over the screen. */
  overlay?: ReactNode;
};

/** Back bar, heading, scrolling body and pinned buttons shared by the setup screens. */
export function SetupFrame({
  title,
  children,
  actions,
  onBack,
  centered,
  step,
  overlay,
}: SetupFrameProps) {
  const router = useRouter();
  return (
    <Screen bottom>
      {onBack === false && !(title && !step) ? null : (
        <TopBar
          title={step ? undefined : title}
          onBack={
            onBack === false ? undefined : (onBack ?? (() => router.back()))
          }
        />
      )}
      <ScrollView
        contentContainerStyle={[
          styles.content,
          centered && styles.centered,
          step && styles.step,
        ]}
        keyboardShouldPersistTaps="handled"
        automaticallyAdjustKeyboardInsets
      >
        {step ? <StepHead icon={step.icon} title={step.title} /> : null}
        {children}
      </ScrollView>
      {actions ? <View style={styles.actions}>{actions}</View> : null}
      {overlay}
    </Screen>
  );
}

/** Fields and blocks stacked with the spacing of the setup forms. */
export function FormStack({
  children,
  flush,
}: {
  children: ReactNode;
  /** No top padding, under a step header. */
  flush?: boolean;
}) {
  return <View style={[styles.form, flush && styles.flush]}>{children}</View>;
}

const styles = StyleSheet.create({
  form: { gap: gap.g3, paddingTop: gap.g2 },
  flush: { paddingTop: 0 },
  content: {
    flexGrow: 1,
    paddingHorizontal: gap.g4,
    paddingBottom: gap.g4,
    width: "100%",
    maxWidth: contentMaxWidth,
    alignSelf: "center",
  },
  centered: { justifyContent: "center", gap: gap.g5 },
  step: { justifyContent: "center", gap: gap.g3 },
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
