import { useCallback, useEffect, useState } from "react";
import { AppState, PermissionsAndroid } from "react-native";

/**
 * Whether the camera may be used (null until known), and a function that asks for it. Looks
 * again when the app returns to the front, where the user may have changed it in Settings.
 */
export function useCameraPermission() {
  const [granted, setGranted] = useState<boolean | null>(null);

  useEffect(() => {
    let mounted = true;
    const check = async () => {
      const now = await PermissionsAndroid.check(
        PermissionsAndroid.PERMISSIONS.CAMERA,
      );
      if (mounted) setGranted(now);
    };
    void check();
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") void check();
    });
    return () => {
      mounted = false;
      subscription.remove();
    };
  }, []);

  const request = useCallback(async () => {
    const result = await PermissionsAndroid.request(
      PermissionsAndroid.PERMISSIONS.CAMERA,
    );
    setGranted(result === PermissionsAndroid.RESULTS.GRANTED);
  }, []);

  return [granted, request] as const;
}
