import { type ReactNode, useEffect, useRef, useState } from "react";
import { StyleSheet, View } from "react-native";
import { Button } from "../../components/button";
import { Screen } from "../../components/screen";
import { TopBar } from "../../components/top-bar";
import { showsRememberTick } from "../../lib/remember-tick-logic";
import { type UnlockResult, useSession } from "../../lib/session";
import { unlockTexts } from "../../lib/unlock-method-logic";
import { useUnlockMethod } from "../../lib/use-unlock-method";
import { gap } from "../../theme";
import { PassphrasePrompt } from "./passphrase-prompt";

type UnlockGateProps = {
  children: ReactNode;
  onBack?: () => void;
  /** Shown while the fingerprint is being asked; a blank screen by default. */
  waiting?: ReactNode;
  /** False where the screen remembers the passphrase itself after unlocking. */
  canRemember?: boolean;
  /** Replaces the full-screen passphrase step (the autofill sheet). */
  renderPrompt?: (props: {
    onSubmit: (passphrase: string, remember: boolean) => Promise<UnlockResult>;
    onBack?: () => void;
    canRemember: boolean;
    /** The tick box text: fingerprint or screen lock. */
    rememberLabel: string;
  }) => ReactNode;
};

/**
 * Shows children while unlocked. Otherwise tries the fingerprint when the passphrase is
 * remembered, and falls back to the passphrase screen.
 */
export function UnlockGate({
  children,
  onBack,
  waiting,
  canRemember = true,
  renderPrompt,
}: UnlockGateProps) {
  const session = useSession();
  const method = useUnlockMethod();
  const texts = unlockTexts(method);
  const [checking, setChecking] = useState(true);
  const [holding, setHolding] = useState(false);
  const tried = useRef(false);
  const wasUnlocked = useRef(false);
  const closed = useRef(false);

  // Locked by idle or by the notification while this gate was showing its content: close the
  // screen instead of asking to unlock. A gate opened later (after any lock) asks as usual.
  const closing =
    !session.unlocked &&
    session.closeOnLock &&
    wasUnlocked.current &&
    onBack !== undefined;

  useEffect(() => {
    if (session.unlocked) {
      wasUnlocked.current = true;
      closed.current = false;
      return;
    }
    if (closing) {
      if (!closed.current) {
        closed.current = true;
        onBack?.();
      }
    }
  }, [session.unlocked, closing, onBack]);

  useEffect(() => {
    if (session.unlocked) {
      tried.current = false;
      return;
    }
    if (closing) return;
    if (!session.foreground) return;
    if (
      tried.current ||
      session.remembered === null ||
      session.keyProtected === null
    ) {
      return;
    }
    tried.current = true;
    if (!session.remembered) {
      if (session.keyProtected) {
        setChecking(false);
        return;
      }
      // A key without a passphrase and no fingerprint: nothing to ask.
      setChecking(true);
      void session.unlockWithPassphrase("").finally(() => setChecking(false));
      return;
    }
    setChecking(true);
    void session.unlockWithFingerprint().finally(() => setChecking(false));
  }, [session, closing]);

  // The hold ends when the session locks again.
  useEffect(() => {
    if (!session.unlocked) setHolding(false);
  }, [session.unlocked]);

  const submit = async (
    passphrase: string,
    remember: boolean,
  ): Promise<UnlockResult> => {
    // Ticked, or the period ended: remember it behind the fingerprint.
    const willRemember =
      method !== "none" && (session.passphraseRequired || remember);
    // Children wait until the remember step is done.
    if (willRemember) setHolding(true);
    const result = await session.unlockWithPassphrase(passphrase);
    if (result !== "ok") {
      setHolding(false);
    } else if (willRemember) {
      // A cancelled or failed fingerprint leaves it unlocked and carries on.
      void session.rememberPassphrase().finally(() => setHolding(false));
    }
    return result;
  };

  if (session.unlocked && holding) {
    return waiting ?? <Screen>{null}</Screen>;
  }
  if (session.unlocked) return children;
  // Closing after such a lock: show nothing while the screen goes away.
  if (closing) return waiting ?? <Screen>{null}</Screen>;
  if (checking) return waiting ?? <Screen>{null}</Screen>;
  if (session.keyProtected === false) {
    // No passphrase to type: the fingerprint is the only way in, so offer it again.
    return (
      <Screen>
        {onBack ? <TopBar onBack={onBack} /> : null}
        <View style={styles.retry}>
          <Button
            variant="filled"
            icon={texts.icon}
            label={texts.unlock}
            large
            full
            onPress={() => {
              setChecking(true);
              void session.unlockWithFingerprint().finally(() => {
                setChecking(false);
              });
            }}
          />
        </View>
      </Screen>
    );
  }
  const tick = showsRememberTick({
    method,
    allowed: canRemember,
    remembered: session.remembered,
    passphraseRequired: session.passphraseRequired,
  });
  const prompt = {
    onSubmit: submit,
    onBack,
    canRemember: tick,
    rememberLabel: texts.remember,
  };
  return renderPrompt ? renderPrompt(prompt) : <PassphrasePrompt {...prompt} />;
}

const styles = StyleSheet.create({
  retry: { flex: 1, justifyContent: "center", padding: gap.g4 },
});
