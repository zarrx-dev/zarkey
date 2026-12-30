/**
 * The one count of unlocked sessions of this run, wired to the notification, the alarm and the
 * phone lock watch.
 */
import { AppState } from "react-native";
import {
  cancelLock,
  clearUnlockedNotice,
  extendUnlockedNotice,
  onLockRequest,
  scheduleLock,
  showUnlockedNotice,
  unwatchPhoneLock,
  watchPhoneLock,
} from "../../modules/zarkey-keystore";
import { createUnlockedNotice } from "./unlocked-notice-logic";

// At app start nothing is unlocked: whatever an earlier process left behind goes.
clearUnlockedNotice();
cancelLock();
unwatchPhoneLock();

const notice = createUnlockedNotice(
  {
    show: showUnlockedNotice,
    extend: extendUnlockedNotice,
    clear: clearUnlockedNotice,
    scheduleLock,
    cancelLock,
    watchPhone: watchPhoneLock,
    unwatchPhone: unwatchPhoneLock,
  },
  Date.now,
  AppState.currentState === "background",
);

AppState.addEventListener("change", (state) => {
  notice.setAway(state === "background");
});
onLockRequest(notice.lockRequested);

export const holdUnlocked = notice.hold;
export const noteUnlockedUse = notice.touch;
export const holdPhoneLock = notice.holdPhoneLock;
