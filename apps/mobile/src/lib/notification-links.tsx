import * as Notifications from "expo-notifications";
import { usePathname, useRootNavigationState, useRouter } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { AppState, StyleSheet, View } from "react-native";
import { Snackbar } from "../components/snackbar";
import { autoOpenBlocked, routeBlocksAutoOpen } from "./auto-open-guard";
import { endBrowser, sweepEndedBrowsers } from "./browsers";
import { requestFinished } from "./finished-request";
import {
  DENY_ACTION,
  denyFromNotification,
  dismissStaleSignIns,
  OPEN_ACTION,
  syncPushRegistrations,
} from "./push";

const BANNER_MS = 12_000;

type Pending = { q: string; rid: string };

/** Whether the screen in front is a request that has ended, which a new one takes the place of. */
function onFinishedRequest(pathname: string): boolean {
  return pathname === "/browsers/request" && requestFinished();
}

function textOf(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

/**
 * Opens the sign-in request screen when a request notification is tapped, whether the app was
 * running, in the background or closed. With the app in the foreground a request opens the screen
 * by itself, on top of the current one; where the owner may be typing it shows a small banner
 * with an Open action instead. On start it also brings the relay's push tokens up to date (no
 * permission prompt; that comes at pairing).
 */
export function NotificationLinks() {
  const router = useRouter();
  const pathname = usePathname();
  const ready = Boolean(useRootNavigationState()?.key);
  const response = Notifications.useLastNotificationResponse();
  const handled = useRef<string | null>(null);
  const handledRequests = useRef(new Set<string>());
  const [banner, setBanner] = useState<Pending | null>(null);
  const pathRef = useRef(pathname);
  pathRef.current = pathname;

  useEffect(() => {
    sweepEndedBrowsers();
    void syncPushRegistrations(false);
    void dismissStaleSignIns();
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") {
        sweepEndedBrowsers();
        void dismissStaleSignIns();
      }
    });
    return () => subscription.remove();
  }, []);

  const open = useCallback(
    (request: Pending, fromTap = false) => {
      if (handledRequests.current.has(request.q)) return;
      handledRequests.current.add(request.q);
      setBanner(null);
      const href = {
        pathname: "/browsers/request",
        params: fromTap ? { ...request, from: "notification" } : request,
      } as const;
      if (onFinishedRequest(pathRef.current)) router.replace(href);
      else router.push(href);
    },
    [router],
  );

  useEffect(() => {
    if (!ready) return;
    const subscription = Notifications.addNotificationReceivedListener(
      (notification) => {
        const data = notification.request.content.data;
        const q = textOf(data?.q);
        const rid = textOf(data?.rid);
        // The browser removed this pairing: forget it quietly.
        if (data?.kind === "unpaired" && rid) {
          endBrowser(rid, "removed-in-browser");
          return;
        }
        if (AppState.currentState !== "active") return;
        if (!q || !rid || handledRequests.current.has(q)) return;
        void Notifications.dismissNotificationAsync(
          notification.request.identifier,
        ).catch(() => undefined);
        const path = pathRef.current;
        if (
          autoOpenBlocked() ||
          (routeBlocksAutoOpen(path) && !onFinishedRequest(path))
        ) {
          setBanner({ q, rid });
          return;
        }
        open({ q, rid });
      },
    );
    return () => subscription.remove();
  }, [ready, open]);

  useEffect(() => {
    if (!ready || !response) return;
    const action = response.actionIdentifier;
    const id = response.notification.request.identifier;
    if (action === DENY_ACTION) {
      if (handled.current === id) return;
      handled.current = id;
      void denyFromNotification(response);
      return;
    }
    if (
      action !== Notifications.DEFAULT_ACTION_IDENTIFIER &&
      action !== OPEN_ACTION
    ) {
      return;
    }
    if (handled.current === id) return;
    const data = response.notification.request.content.data;
    const q = textOf(data?.q);
    const rid = textOf(data?.rid);
    if (!q || !rid) return;
    handled.current = id;
    void Notifications.dismissNotificationAsync(id).catch(() => undefined);
    open({ q, rid }, true);
  }, [ready, response, open]);

  return (
    <View pointerEvents="box-none" style={StyleSheet.absoluteFill}>
      <Snackbar
        visible={banner !== null}
        icon="shield"
        text="Browser request"
        duration={BANNER_MS}
        onDismiss={() => setBanner(null)}
        action={{
          label: "Open",
          onPress: () => {
            if (banner) open(banner);
          },
        }}
      />
    </View>
  );
}
