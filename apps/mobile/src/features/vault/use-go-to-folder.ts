import { useNavigation, useRouter } from "expo-router";
import { useCallback } from "react";
import { folderStepsBack } from "../../lib/folder-route";

/**
 * Opens a folder without piling up screens: back to it when the stack has it, else
 * in place of this screen. "" is the vault root. `router.dismissTo` cannot do this
 * for a folder, as it only changes the params of a folder screen already on top.
 */
export function useGoToFolder(): (path: string) => void {
  const router = useRouter();
  const navigation = useNavigation();
  return useCallback(
    (path: string) => {
      if (!path) {
        router.dismissTo("/");
        return;
      }
      const state = navigation.getState();
      const steps = state
        ? folderStepsBack(state.routes, state.index, path)
        : null;
      if (steps === null) {
        router.replace({ pathname: "/vault/folder", params: { path } });
      } else if (steps > 0) {
        router.dismiss(steps);
      }
    },
    [router, navigation],
  );
}
