import { requireNativeModule } from "expo";

/** What Google Play offers for this app. */
export type AppUpdate = {
  versionCode: number;
  /** 0 to 5, as set on the release. */
  priority: number;
  flexible: boolean;
  immediate: boolean;
  /** A flexible update is downloaded and waits to be installed. */
  downloaded: boolean;
  /** An update started earlier is still under way. */
  inProgress: boolean;
};

export type AppUpdateType = "flexible" | "immediate";

export type AppUpdateStart = "started" | "cancelled" | "failed";

type ZarkeyUpdateNative = {
  checkAppUpdate(): Promise<AppUpdate | null>;
  startAppUpdate(type: AppUpdateType): Promise<AppUpdateStart>;
  completeAppUpdate(): Promise<boolean>;
  addListener(
    name: "onAppUpdateDownloaded",
    listener: () => void,
  ): { remove(): void };
};

let native: ZarkeyUpdateNative | null | undefined;

function updateNative(): ZarkeyUpdateNative | null {
  if (native === undefined) {
    try {
      native = requireNativeModule<ZarkeyUpdateNative>("ZarkeyUpdate");
    } catch {
      native = null;
    }
  }
  return native;
}

/**
 * The available or waiting update, or null when there is none, the app was not installed by
 * Google Play, or anything went wrong.
 */
export async function checkAppUpdate(): Promise<AppUpdate | null> {
  try {
    return (await updateNative()?.checkAppUpdate()) ?? null;
  } catch {
    return null;
  }
}

/** Opens Google Play's update screen and says what the user did with it. */
export async function startAppUpdate(
  type: AppUpdateType,
): Promise<AppUpdateStart> {
  try {
    return (await updateNative()?.startAppUpdate(type)) ?? "failed";
  } catch {
    return "failed";
  }
}

/** Installs a downloaded flexible update, which restarts the app; false when it could not. */
export async function completeAppUpdate(): Promise<boolean> {
  try {
    return (await updateNative()?.completeAppUpdate()) ?? false;
  } catch {
    return false;
  }
}

/** Calls `listener` when a flexible update finished downloading. */
export function onAppUpdateDownloaded(listener: () => void): () => void {
  try {
    const subscription = updateNative()?.addListener(
      "onAppUpdateDownloaded",
      listener,
    );
    return () => subscription?.remove();
  } catch {
    return () => undefined;
  }
}
