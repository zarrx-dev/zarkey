import { IS_DEV } from "../lib/config.ts";
import {
  cancel,
  discard,
  pendingPassword,
  probe,
  renamePhone,
  resume,
  selectPhone,
  setDevTarget,
  startFill,
  startPairing,
  startSave,
  tabClosed,
  tabNavigated,
  unpair,
  usePassword,
  view,
} from "../lib/controller.ts";
import { isDropMessageType, parseDropMessage } from "../lib/drop-messages.ts";
import { HIDDEN_KEY, SHOW_KEY } from "../lib/drop-settings.ts";
import {
  dropStateChanged,
  dropTabClosed,
  handleDrop,
  pushDrops,
} from "../lib/fill-drop.ts";
import type { Request } from "../lib/messages.ts";
import {
  checkPairings,
  ensureCheckAlarm,
  handleAlarm,
} from "../lib/pairing-life.ts";
import { syncRegistration } from "../lib/registration.ts";
import { isPageMessageType, parsePageMessage } from "../lib/save-messages.ts";
import {
  dropOffers,
  handlePage,
  offerTabClosed,
  pushCards,
  SWEEP_ALARM,
  sweepOffers,
} from "../lib/save-offer.ts";
import { OFFER_KEY } from "../lib/save-settings.ts";
import { isFromOwnPage, pageSender } from "../lib/sender.ts";
import {
  CURRENT_KEY,
  PAIRINGS_KEY,
  type PopupState,
  setState,
} from "../lib/state.ts";
import { lockStorage } from "../lib/storage-access.ts";
import {
  onUpdateAvailable,
  popupClosed,
  popupOpened,
  watchIdle,
} from "../lib/updater.ts";

async function handle(request: Request): Promise<unknown> {
  switch (request.type) {
    case "view":
      return view();
    case "probe":
      return probe();
    case "start-pairing":
      await startPairing();
      return view();
    case "fill":
      await startFill(request.want);
      return view();
    // These two do not answer with the view: their result is shown once, and
    // the popup reads it itself.
    case "use-password":
      await usePassword(request.password);
      return { ok: true };
    case "save":
      await startSave(request.id);
      return { ok: true };
    case "copy-password":
      return pendingPassword(request.id);
    case "discard":
      await discard(request.id);
      return view();
    case "cancel":
      await cancel();
      return view();
    case "reset":
      await setState({ kind: "idle" });
      return view();
    case "unpair":
      await unpair(request.id);
      return view();
    case "select-phone":
      await selectPhone(request.id);
      return view();
    case "rename-phone":
      await renamePhone(request.id, request.name);
      return view();
    case "dev:target":
      if (IS_DEV) {
        await setDevTarget(request.origin);
      }
      return { ok: IS_DEV };
  }
}

export default defineBackground(() => {
  // First, before anything here touches storage.
  void lockStorage();
  chrome.runtime.onMessage.addListener((request: Request, sender, respond) => {
    // A content script has its own few messages, checked on their own.
    if (isPageMessageType(request)) {
      const from = pageSender(sender);
      const message = parsePageMessage(request);
      if (!from || !message) {
        return false;
      }
      handlePage(message, from).then(respond, () => respond(null));
      return true;
    }
    // So does the dropdown in a page's login boxes.
    if (isDropMessageType(request)) {
      const from = pageSender(sender);
      const message = parseDropMessage(request);
      if (!from || !message) {
        return false;
      }
      handleDrop(message, from).then(respond, () => respond(null));
      return true;
    }
    // Apart from those, only our own pages may talk to the service worker.
    if (!isFromOwnPage(sender)) {
      return false;
    }
    handle(request).then(respond, () => respond(null));
    return true;
  });
  chrome.runtime.onConnect.addListener((port) => {
    if (!port.sender || !isFromOwnPage(port.sender) || port.name !== "popup") {
      return;
    }
    popupOpened();
    port.onDisconnect.addListener(popupClosed);
  });
  chrome.runtime.onUpdateAvailable.addListener(onUpdateAvailable);
  watchIdle();
  chrome.tabs.onRemoved.addListener((tabId) => {
    void tabClosed(tabId);
    void offerTabClosed(tabId);
    void dropTabClosed(tabId);
  });
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "session" && changes.state) {
      // A card's Save is off while another request waits.
      void pushCards();
      const { oldValue, newValue } = changes.state;
      void dropStateChanged(
        oldValue as PopupState | undefined,
        newValue as PopupState | undefined,
      );
    } else if (
      area === "local" &&
      (changes[PAIRINGS_KEY] || changes[CURRENT_KEY])
    ) {
      // A card and a dropdown list the phones.
      void pushCards();
      void pushDrops();
    } else if (area === "local") {
      if (changes[OFFER_KEY]) {
        if (changes[OFFER_KEY].newValue === false) {
          void dropOffers();
        }
        void syncRegistration();
      }
      if (changes[SHOW_KEY] || changes[HIDDEN_KEY]) {
        void pushDrops();
        void syncRegistration();
      }
    }
  });
  chrome.permissions.onAdded.addListener(() => {
    void syncRegistration();
  });
  chrome.permissions.onRemoved.addListener(() => {
    void syncRegistration();
    void pushDrops();
  });
  chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
    if (changeInfo.url !== undefined) {
      void tabNavigated(tabId, changeInfo.url);
    }
  });
  chrome.alarms.onAlarm.addListener((alarm) => {
    if (alarm.name === SWEEP_ALARM) {
      void sweepOffers();
    } else {
      void handleAlarm(alarm.name);
    }
  });
  chrome.runtime.onStartup.addListener(() => {
    void checkPairings();
    void syncRegistration();
  });
  chrome.runtime.onInstalled.addListener(() => {
    void checkPairings();
    void syncRegistration();
  });
  void ensureCheckAlarm();
  void resume().then(sweepOffers);
  void syncRegistration();
});
