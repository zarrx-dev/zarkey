import { IS_DEV } from "../lib/config.ts";
import {
  cancel,
  probe,
  renamePhone,
  resume,
  selectPhone,
  setDevTarget,
  startFill,
  startPairing,
  tabClosed,
  tabNavigated,
  unpair,
  view,
} from "../lib/controller.ts";
import type { Request } from "../lib/messages.ts";
import {
  checkPairings,
  ensureCheckAlarm,
  handleAlarm,
} from "../lib/pairing-life.ts";
import { setState } from "../lib/state.ts";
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
  chrome.runtime.onMessage.addListener((request: Request, sender, respond) => {
    // Only our own pages may talk to the service worker.
    if (sender.id !== chrome.runtime.id) {
      return false;
    }
    handle(request).then(respond, () => respond(null));
    return true;
  });
  chrome.runtime.onConnect.addListener((port) => {
    if (port.sender?.id !== chrome.runtime.id || port.name !== "popup") {
      return;
    }
    popupOpened();
    port.onDisconnect.addListener(popupClosed);
  });
  chrome.runtime.onUpdateAvailable.addListener(onUpdateAvailable);
  watchIdle();
  chrome.tabs.onRemoved.addListener((tabId) => {
    void tabClosed(tabId);
  });
  chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
    if (changeInfo.url !== undefined) {
      void tabNavigated(tabId, changeInfo.url);
    }
  });
  chrome.alarms.onAlarm.addListener((alarm) => {
    void handleAlarm(alarm.name);
  });
  chrome.runtime.onStartup.addListener(() => {
    void checkPairings();
  });
  chrome.runtime.onInstalled.addListener(() => {
    void checkPairings();
  });
  void ensureCheckAlarm();
  void resume();
});
