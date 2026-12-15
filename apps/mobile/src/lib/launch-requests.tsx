import { useRootNavigationState, useRouter } from "expo-router";
import { useEffect } from "react";
import {
  onLaunchRequest,
  takeLaunchRequest,
} from "../../modules/zarkey-keystore";
import { setPendingSave } from "./pending-save";

/**
 * Acts on what started the app from outside: the prefilled New entry form of a login that could
 * not be saved in the background (that save runs in the transparent autofill activity, see
 * `autofill-flow.tsx`) or Android's autofill settings button (opens the Autofill screen). Handles
 * the request that started the app and those that arrive while it runs.
 */
export function LaunchRequests() {
  const router = useRouter();
  const ready = Boolean(useRootNavigationState()?.key);

  useEffect(() => {
    if (!ready) return;
    const handle = () => {
      const request = takeLaunchRequest();
      if (!request) return;
      if (request.kind === "route") {
        if (request.route === "/settings/autofill") {
          router.push("/settings/autofill");
        }
        return;
      }
      setPendingSave(request);
      router.push({
        pathname: "/entry/edit",
        params: { autofill: "1", saveError: request.error ?? "failed" },
      });
    };
    handle();
    return onLaunchRequest(handle);
  }, [ready, router]);

  return null;
}
