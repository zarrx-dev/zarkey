import { type ReactNode, useEffect, useRef, useState } from "react";
import { StyleSheet, View } from "react-native";
import { Button } from "../../components/button";
import { Dialog } from "../../components/dialog";
import { Screen } from "../../components/screen";
import { TopBar } from "../../components/top-bar";
import { type UnlockResult, useSession } from "../../lib/session";
import { gap } from "../../theme";
import { PassphrasePrompt } from "./passphrase-prompt";

type UnlockGateProps = {
  children: ReactNode;
  onBack?: () => void;
  /** Shown while the fingerprint is being asked; a blank screen by default. */
  waiting?: ReactNode;
  /** Replaces the full-screen passphrase step (the autofill sheet). */
  renderPrompt?: (props: {
    onSubmit: (passphrase: string) => Promise<UnlockResult>;
    onBack?: () => void;
  }) => ReactNode;
};

// Asked once per app run; declining is remembered until the app restarts.
let rememberDeclined = false;

/**
 * Shows children while unlocked. Otherwise tries the fingerprint when the passphrase is
 * remembered, and falls back to the passphrase screen.
 */
export function UnlockGate({
  children,
  onBack,
  waiting,
  renderPrompt,
}: UnlockGateProps) {
  const session = useSession();
  const [checking, setChecking] = useState(true);
  const [offer, setOffer] = useState(false);
  const [holding, setHolding] = useState(false);
  const tried = useRef(false);
  const wasUnlocked = useRef(false);
  const closed = useRef(false);

  // Locked by idle while this gate was showing its content: close the screen instead of
  // asking to unlock. A gate opened later (after any lock) asks as usual.
  const closeOnIdle =
    !session.unlocked &&
    session.lockedBy === "idle" &&
    wasUnlocked.current &&
    onBack !== undefined;

  useEffect(() => {
    if (session.unlocked) {
      wasUnlocked.current = true;
      closed.current = false;
      return;
    }
    if (closeOnIdle) {
      if (!closed.current) {
        closed.current = true;
        onBack?.();
      }
    }
  }, [session.unlocked, closeOnIdle, onBack]);

  useEffect(() => {
    if (session.unlocked) {
      tried.current = false;
      return;
    }
    if (closeOnIdle) return;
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
  }, [session, closeOnIdle]);

  // The hold ends when the session locks again.
  useEffect(() => {
    if (!session.unlocked) {
      setHolding(false);
      setOffer(false);
    }
  }, [session.unlocked]);

  const submit = async (passphrase: string): Promise<UnlockResult> => {
    const wasRequired = session.passphraseRequired;
    const willOffer = !wasRequired && !session.remembered && !rememberDeclined;
    // Children wait until the remember step is done.
    if (wasRequired || willOffer) setHolding(true);
    const result = await session.unlockWithPassphrase(passphrase);
    if (result !== "ok") {
      setHolding(false);
    } else if (wasRequired) {
      // The period ended: remember it again behind the fingerprint.
      void session.rememberPassphrase().finally(() => setHolding(false));
    } else if (willOffer) {
      setOffer(true);
    }
    return result;
  };

  const dialog = (
    <Dialog
      visible={offer}
      onClose={() => {
        rememberDeclined = true;
        setOffer(false);
        setHolding(false);
      }}
      title="Remember with fingerprint?"
      actions={
        <>
          <Button
            variant="text"
            label="Not now"
            onPress={() => {
              rememberDeclined = true;
              setOffer(false);
              setHolding(false);
            }}
          />
          <Button
            variant="text"
            label="Remember"
            onPress={() => {
              setOffer(false);
              void session
                .rememberPassphrase()
                .finally(() => setHolding(false));
            }}
          />
        </>
      }
    />
  );

  if (session.unlocked && holding) {
    return (
      <>
        {waiting ?? <Screen>{null}</Screen>}
        {dialog}
      </>
    );
  }
  if (session.unlocked) {
    return (
      <>
        {children}
        {dialog}
      </>
    );
  }
  // Closing after an idle lock: show nothing while the screen goes away.
  if (closeOnIdle) return waiting ?? <Screen>{null}</Screen>;
  if (checking) return waiting ?? <Screen>{null}</Screen>;
  if (session.keyProtected === false) {
    // No passphrase to type: the fingerprint is the only way in, so offer it again.
    return (
      <Screen>
        {onBack ? <TopBar onBack={onBack} /> : null}
        <View style={styles.retry}>
          <Button
            variant="filled"
            icon="finger"
            label="Unlock with fingerprint"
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
  return (
    <>
      {renderPrompt ? (
        renderPrompt({ onSubmit: submit, onBack })
      ) : (
        <PassphrasePrompt onSubmit={submit} onBack={onBack} />
      )}
      {dialog}
    </>
  );
}

const styles = StyleSheet.create({
  retry: { flex: 1, justifyContent: "center", padding: gap.g4 },
});
