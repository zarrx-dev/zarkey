import { sealAnswer } from "@zarkey/protocol";
import Constants from "expo-constants";
import * as Notifications from "expo-notifications";
import * as TaskManager from "expo-task-manager";
import { AppState, Platform } from "react-native";
import {
  endBrowser,
  listBrowsers,
  readBrowserSecrets,
  updateBrowser,
} from "./browsers";
import { isEnded } from "./pairing-time";
import {
  postAnswer,
  RelayRequestError,
  registerPush,
  setPairingExpiry,
  updatePush,
} from "./relay-client";

export const SIGN_IN_CHANNEL = "sign-in-requests";
/** The relay sends this as `categoryId` in the push message. No `-` or `:` allowed in it. */
export const SIGN_IN_CATEGORY = "signinrequest";
export const OPEN_ACTION = "open";
export const DENY_ACTION = "deny";
const RESPONSE_TASK = "zarkey-notification-response";
/**
 * Bump to make every paired browser re-send its registration once. Version 2: the app tells the
 * relay it presents sign-in notifications itself (data-only pushes).
 */
const PUSH_VERSION = 2;

const denied = new Set<string>();

function textOf(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

/**
 * Sends the sealed "denied" answer for a request notification and dismisses it. Used by the
 * Deny button, in the app or from the background task. Never throws, logs nothing.
 */
export async function denyFromNotification(
  response: Notifications.NotificationResponse,
): Promise<void> {
  const request = response.notification.request;
  const data = request.content.data;
  const q = textOf(data?.q);
  const rid = textOf(data?.rid);
  try {
    if (q && rid && !denied.has(`${rid}:${q}`)) {
      denied.add(`${rid}:${q}`);
      const browser = listBrowsers().find((b) => b.rid === rid);
      if (browser) {
        const secrets = await readBrowserSecrets(browser);
        await postAnswer(
          browser.relayUrl,
          sealAnswer({ pairKey: secrets.pairKey, rid, t: secrets.t }, q, {
            status: "denied",
          }),
        );
      }
    }
  } catch {
    // The request times out on its own.
  }
  await Notifications.dismissNotificationAsync(request.identifier).catch(
    () => undefined,
  );
}

/**
 * A data-only push as the background task receives it: a new sign-in request, its end, or the
 * browser removing this pairing.
 */
export type SignInPush =
  | { kind: "signin"; q: string; rid: string }
  | { kind: "signin-done"; q: string }
  | { kind: "unpaired"; rid: string };

/** Reads a data-only push from the background task data, else null. */
export function signInFromTaskData(
  data: Record<string, unknown> | undefined,
): SignInPush | null {
  try {
    const raw = textOf(data?.dataString);
    const parsed: unknown = raw ? JSON.parse(raw) : data;
    if (typeof parsed !== "object" || parsed === null) return null;
    const item = parsed as Record<string, unknown>;
    if (item.kind === "unpaired") {
      const unpairedRid = textOf(item.rid);
      return unpairedRid ? { kind: "unpaired", rid: unpairedRid } : null;
    }
    const q = textOf(item.q);
    if (!q) return null;
    if (item.kind === "signin-done") return { kind: "signin-done", q };
    const rid = textOf(item.rid);
    return item.kind === "signin" && rid ? { kind: "signin", q, rid } : null;
  } catch {
    return null;
  }
}

/** Presented sign-in notifications older than this are gone from the relay (it keeps a request about a minute). */
export const SIGN_IN_STALE_MS = 75_000;

/** Removes the sign-in notification of request `q`, if it is showing. Never throws. */
export async function dismissSignIn(q: string): Promise<void> {
  await Notifications.dismissNotificationAsync(q).catch(() => undefined);
}

/** Removes presented sign-in notifications whose request has certainly expired. No network. */
export async function dismissStaleSignIns(
  now: number = Date.now(),
): Promise<void> {
  try {
    const shown = await Notifications.getPresentedNotificationsAsync();
    await Promise.all(
      shown
        .filter((n) => {
          const data = n.request.content.data;
          return (
            textOf(data?.q) !== null &&
            textOf(data?.rid) !== null &&
            now - n.date > SIGN_IN_STALE_MS
          );
        })
        .map((n) =>
          Notifications.dismissNotificationAsync(n.request.identifier).catch(
            () => undefined,
          ),
        ),
    );
  } catch {
    // Nothing to clean up.
  }
}

/** Shows the sign-in notification with its Open and Deny buttons (data-only push, app not open). */
async function presentSignIn(request: {
  q: string;
  rid: string;
}): Promise<void> {
  await ensureChannel();
  await Notifications.scheduleNotificationAsync({
    // The request id, so the notification can be dismissed when the request ends.
    identifier: request.q,
    content: {
      title: "Browser request",
      body: "Open Zarkey to review it",
      data: { q: request.q, rid: request.rid },
      categoryIdentifier: SIGN_IN_CATEGORY,
      priority: Notifications.AndroidNotificationPriority.HIGH,
    },
    trigger: { channelId: SIGN_IN_CHANNEL },
  });
}

// Runs for action taps (Deny) and for data-only sign-in pushes when the app is not in front
// (the module must load at app start, so index.ts imports this file). In front, the in-app
// listener in notification-links.tsx handles the push, so nothing is shown here.
TaskManager.defineTask<Notifications.NotificationTaskPayload>(
  RESPONSE_TASK,
  async ({ data }) => {
    if (!data) return;
    if ("actionIdentifier" in data) {
      if (data.actionIdentifier === DENY_ACTION) {
        await denyFromNotification(data);
      }
      return;
    }
    const push = signInFromTaskData(data.data);
    if (!push) return;
    // The browser removed this pairing: forget it quietly, nothing is shown.
    if (push.kind === "unpaired") {
      endBrowser(push.rid, "removed-in-browser");
      return;
    }
    // The request ended: take its notification away, whether or not the app is in front.
    if (push.kind === "signin-done") {
      await dismissSignIn(push.q);
      return;
    }
    if (AppState.currentState === "active") return;
    await presentSignIn(push).catch(() => undefined);
  },
);
Notifications.registerTaskAsync(RESPONSE_TASK).catch(() => undefined);

// In the background the system notification is the whole point. With the app open, a sign-in
// request opens the request screen (or an in-app banner), so the system banner stays away.
Notifications.setNotificationHandler({
  handleNotification: async (notification) => {
    const data = notification.request.content.data;
    if (data?.kind === "unpaired") {
      return {
        shouldShowBanner: false,
        shouldShowList: false,
        shouldPlaySound: false,
        shouldSetBadge: false,
      };
    }
    const inApp =
      AppState.currentState === "active" &&
      textOf(data?.q) !== null &&
      textOf(data?.rid) !== null;
    return {
      shouldShowBanner: !inApp,
      shouldShowList: !inApp,
      shouldPlaySound: true,
      shouldSetBadge: false,
    };
  },
});

async function ensureChannel(): Promise<void> {
  if (Platform.OS !== "android") return;
  await Notifications.setNotificationChannelAsync(SIGN_IN_CHANNEL, {
    name: "Sign-in requests",
    importance: Notifications.AndroidImportance.HIGH,
  });
  await Notifications.setNotificationCategoryAsync(SIGN_IN_CATEGORY, [
    {
      identifier: OPEN_ACTION,
      buttonTitle: "Open",
      options: { opensAppToForeground: true },
    },
    {
      identifier: DENY_ACTION,
      buttonTitle: "Deny",
      options: { opensAppToForeground: false },
    },
  ]);
}

/** Whether notifications are allowed; asks the owner only when `ask` is set. */
async function permitted(ask: boolean): Promise<boolean> {
  const current = await Notifications.getPermissionsAsync();
  if (current.granted) return true;
  if (!ask || !current.canAskAgain) return false;
  return (await Notifications.requestPermissionsAsync()).granted;
}

function projectId(): string | undefined {
  const extra = Constants.expoConfig?.extra as
    | { eas?: { projectId?: string } }
    | undefined;
  return extra?.eas?.projectId ?? Constants.easConfig?.projectId;
}

/**
 * Makes sure the relay knows this phone's push token for every paired browser: registers the
 * browsers it has not seen and updates those whose token changed. Asks for the notification
 * permission only with `ask` (right after a pairing); a denied permission leaves the browsers
 * paired. Never throws and never logs the token.
 */
export async function syncPushRegistrations(ask: boolean): Promise<void> {
  try {
    const browsers = listBrowsers();
    if (browsers.length === 0) return;
    await ensureChannel();
    if (!(await permitted(ask))) return;
    const id = projectId();
    if (!id) return;
    const pushToken = (
      await Notifications.getExpoPushTokenAsync({
        projectId: id,
      })
    ).data;
    for (const browser of browsers) {
      if (isEnded(browser, Date.now())) {
        endBrowser(browser.rid, "time");
        continue;
      }
      if (
        browser.registered &&
        browser.pushToken === pushToken &&
        browser.pushVersion === PUSH_VERSION
      ) {
        continue;
      }
      try {
        const secrets = await readBrowserSecrets(browser);
        // The end time the relay holds after this registration; undefined when not known.
        let relayExpiry: number | null | undefined;
        if (!browser.registered) {
          relayExpiry = browser.expiresAt ?? null;
          try {
            await registerPush(browser.relayUrl, {
              rid: browser.rid,
              tokenHash: browser.tokenHash,
              pushToken,
              selfPresent: true,
              ...(browser.phoneTokenHash
                ? { phoneTokenHash: browser.phoneTokenHash }
                : {}),
              expiresAt: browser.expiresAt ?? null,
            });
          } catch (error) {
            // Already known to the relay: only its token needs refreshing.
            if (
              !(error instanceof RelayRequestError && error.code === "exists")
            ) {
              throw error;
            }
            relayExpiry = undefined;
            await updatePush(browser.relayUrl, {
              rid: browser.rid,
              token: secrets.t,
              pushToken,
              selfPresent: true,
            });
          }
        } else {
          await updatePush(browser.relayUrl, {
            rid: browser.rid,
            token: secrets.t,
            pushToken,
            selfPresent: true,
          });
        }
        updateBrowser(browser.rid, {
          registered: true,
          pushToken,
          pushVersion: PUSH_VERSION,
        });
        if (!browser.registered) {
          // The owner may have changed the end time while the registration was in flight (the
          // change was then only stored): send the current value when it differs from what the
          // relay got, or always when the relay already knew the pairing.
          const current = listBrowsers().find((b) => b.rid === browser.rid);
          const wanted = current?.expiresAt ?? null;
          if (current && secrets.pt && wanted !== relayExpiry) {
            await setPairingExpiry(browser.relayUrl, {
              rid: browser.rid,
              phoneToken: secrets.pt,
              expiresAt: wanted,
            });
          }
        }
      } catch (error) {
        // The relay says the pairing is over (or its end time passed): drop it here too.
        if (
          error instanceof RelayRequestError &&
          (error.code === "bad_expiry" || error.code === "pairing_ended")
        ) {
          endBrowser(browser.rid, "time");
        }
        // Otherwise retried on the next app start.
      }
    }
  } catch {
    // No token yet (offline, no Google services): retried on the next app start.
  }
}
