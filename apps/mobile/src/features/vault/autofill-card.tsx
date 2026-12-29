import { useFocusEffect, useRouter } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { AppState } from "react-native";
import {
  type BrowserAutofillState,
  getBrowserAutofillStates,
  isAutofillEnabled,
  openBrowserAutofillSettings,
  openChrome,
  requestAutofillService,
} from "../../../modules/zarkey-keystore";
import { Banner } from "../../components/banner";
import { Button } from "../../components/button";
import {
  readCardChoices,
  snoozeAutofillCard,
  snoozeBrowserCard,
  stopAutofillCards,
  stopBrowserCard,
} from "../../lib/autofill-card";
import {
  type AutofillCard as Card,
  cardTitle,
  decideCard,
} from "../../lib/autofill-card-logic";

/** The card to show, read again on screen focus and when the app returns. */
function useCard(): { card: Card | null; refresh: () => void } {
  const [card, setCard] = useState<Card | null>(null);
  const latest = useRef(0);

  const refresh = useCallback(() => {
    const run = ++latest.current;
    const on = isAutofillEnabled();
    void (on ? getBrowserAutofillStates() : Promise.resolve([])).then(
      (browsers: BrowserAutofillState[]) => {
        // A later read wins.
        if (run !== latest.current) return;
        setCard(decideCard(on, browsers, readCardChoices(), Date.now()));
      },
    );
  }, []);

  useFocusEffect(refresh);

  useEffect(() => {
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") refresh();
    });
    return () => subscription.remove();
  }, [refresh]);

  return { card, refresh };
}

/** Offers autofill, or autofill in a browser that does not use it (design 2026-12-29-09). */
export function AutofillCard({ visible }: { visible: boolean }) {
  const router = useRouter();
  const { card, refresh } = useCard();
  if (!visible || !card) return null;

  const never = () => {
    if (card.kind === "autofill") stopAutofillCards();
    else stopBrowserCard(card.browsers.map((browser) => browser.packageName));
    refresh();
  };

  const notNow = () => {
    if (card.kind === "autofill") snoozeAutofillCard();
    else snoozeBrowserCard();
    refresh();
  };

  const turnOn = () => {
    if (card.kind === "autofill") {
      requestAutofillService();
      return;
    }
    const [only, ...others] = card.browsers;
    if (only && others.length === 0) {
      if (openBrowserAutofillSettings(only.packageName)) return;
      if (only.packageName === "com.android.chrome" && openChrome()) return;
    }
    router.push("/settings/autofill");
  };

  return (
    <Banner
      icon={card.kind === "autofill" ? "user" : "globe"}
      title={cardTitle(card)}
    >
      <Button variant="text" label="Never" onPress={never} />
      <Button variant="text" label="Not now" onPress={notNow} />
      <Button variant="filled" label="Turn on" onPress={turnOn} />
    </Banner>
  );
}
