import { requireNativeModule } from "expo";

/** What the autofill activity was opened for. */
export type AutofillMode =
  | "fill"
  | "search"
  | "otp"
  | "generate"
  | "saveLogin"
  | "updateGenerated";

export type AutofillRequest = {
  mode: AutofillMode;
  /** Store path of the entry to fill, in fill and one-time-code mode. */
  path: string | null;
  /** Package of the app being filled; null for a web page. */
  packageName: string | null;
  webDomain: string | null;
  /** The app's name, or the web domain: what the picker's title says. */
  label: string;
  /** Kinds of the fields to fill: USERNAME, PASSWORD, ONE_TIME_CODE. */
  kinds: string[];
  /** The screen being filled has a one-time-code field of its own. */
  hasCodeField: boolean;
  /** A password field is among the fields to fill. */
  hasPasswordField: boolean;
  /** Generate mode: where the new entry goes (site or app name), its url and its app package. */
  targetPath: string | null;
  targetUrl: string | null;
  targetApp: string | null;
  /** Generate mode: the username already typed into the form, if any. */
  username: string | null;
  /** Save modes: the login to save, and for a generated entry which record and entry to correct. */
  savePath: string | null;
  saveUrl: string | null;
  saveApp: string | null;
  saveUsername: string | null;
  savePassword: string | null;
  generatedId: string | null;
  generatedPath: string | null;
};

export type FillValues = {
  username?: string | null;
  password?: string | null;
  oneTimeCode?: string | null;
};

/** What the next screen needs to know about a fill: the entry, and whether it has a code. */
export type FillSummary = {
  path: string | null;
  hasCode: boolean;
};

/**
 * A login typed into another app. The transparent autofill activity saves it; when that fails the
 * New entry form opens with it prefilled and `error` says why.
 */
export type SaveLoginRequest = {
  kind: "save";
  /** Set when it comes back as the form after a failed background save. */
  error?: "exists" | "hasLogin" | "failed" | null;
  /** Where the entry starts: the web domain, else the app's name. */
  path: string;
  url: string;
  /** The package to remember the entry for; null for a web page. */
  appPackage: string | null;
  username: string | null;
  password: string;
};

/**
 * The save prompt came for the account whose password Zarkey just generated: its entry is
 * corrected in the background, without a form, in the transparent autofill activity.
 */
export type UpdateGeneratedRequest = {
  kind: "updateGenerated";
  /** The pending record to drop once the entry is corrected. */
  recordId: string;
  /** The entry that was saved when the password was generated. */
  currentPath: string;
  /** The site or app name the entry belongs under. */
  path: string;
  url: string;
  appPackage: string | null;
  /** What was typed into the form; null when nothing was. */
  username: string | null;
  password: string;
};

export type LaunchRequest = SaveLoginRequest | { kind: "route"; route: string };

export type RememberedApp = { packageName: string; path: string };

/** An installed browser and whether it hands its forms to the autofill service; null: unknown. */
export type BrowserAutofillState = {
  packageName: string;
  label: string;
  state: "on" | "off" | null;
};

type RawLaunchRequest =
  | {
      kind: "save";
      path: string | null;
      url: string | null;
      appPackage: string | null;
      username: string | null;
      password: string | null;
      error: string | null;
    }
  | { kind: "route"; route: string | null };

type ZarkeyAutofillNative = {
  getAutofillRequest(): AutofillRequest | null;
  finishAutofill(
    values: Record<string, string | null>,
    path: string | null,
    hasCode: boolean,
  ): void;
  cancelAutofill(): void;
  forgetStore(): void;
  openSaveForm(error: string): void;
  rememberGeneratedPassword(
    path: string,
    password: string,
    username: string | null,
    saved: boolean,
  ): void;
  dropGeneratedPassword(id: string): void;
  indexSyncEntry(path: string, appPackage: string | null): Promise<void>;
  indexRenameEntry(from: string, to: string | null): Promise<void>;
  indexRemember(path: string, appPackage: string): Promise<void>;
  indexList(): RememberedApp[];
  isAutofillEnabled(): boolean;
  requestAutofillService(): void;
  disableAutofillService(): void;
  openChrome(): boolean;
  getBrowserAutofillStates(): Promise<BrowserAutofillState[]>;
  openBrowserAutofillSettings(packageName: string): boolean;
  moveTaskToBack(): boolean;
  showToast(text: string): boolean;
  takeLaunchRequest(): RawLaunchRequest | null;
  addListener(
    name: "onLaunchRequest",
    listener: () => void,
  ): {
    remove(): void;
  };
};

let native: ZarkeyAutofillNative | null | undefined;

/** The native module, or null where autofill does not exist (other platforms). */
function autofillNative(): ZarkeyAutofillNative | null {
  if (native === undefined) {
    try {
      native = requireNativeModule<ZarkeyAutofillNative>("ZarkeyAutofill");
    } catch {
      native = null;
    }
  }
  return native;
}

/** The request this activity was started for, or null when the app was opened normally. */
export function getAutofillRequest(): AutofillRequest | null {
  try {
    return autofillNative()?.getAutofillRequest() ?? null;
  } catch {
    return null;
  }
}

/**
 * Puts the values into the requested fields and closes the autofill activity with them as the
 * result. `summary` says which entry it came from, so the next screen can offer its one-time
 * code. Throws when there is nothing to fill. The values are not logged or kept.
 */
export function finishAutofill(
  values: FillValues,
  summary: FillSummary = { path: null, hasCode: false },
): void {
  const target = autofillNative();
  if (!target) throw new Error("Autofill is not available");
  target.finishAutofill(
    {
      USERNAME: values.username ?? null,
      PASSWORD: values.password ?? null,
      ONE_TIME_CODE: values.oneTimeCode ?? null,
    },
    summary.path,
    summary.hasCode,
  );
}

/**
 * Forgets what autofill kept about the store's entries, when the store is removed: recent fills,
 * remembered apps and generated passwords.
 */
export function forgetStore(): void {
  try {
    autofillNative()?.forgetStore();
  } catch {
    // The removal of the store goes on either way.
  }
}

/** Closes the autofill activity without filling. */
export function cancelAutofill(): void {
  try {
    autofillNative()?.cancelAutofill();
  } catch {
    // Nothing more to do; the activity ends when the user leaves.
  }
}

/**
 * A background save failed: opens the prefilled New entry form in the app (with `error` shown)
 * and closes the autofill activity. The login travels natively, never through JavaScript.
 */
export function openSaveForm(
  error: NonNullable<SaveLoginRequest["error"]>,
): void {
  try {
    autofillNative()?.openSaveForm(error);
  } catch {
    cancelAutofill();
  }
}

/**
 * Notes that the password just generated for this request was saved as `path` (`saved` false: it
 * could not be saved, and the save prompt that follows creates the entry). Only salted hashes are
 * kept, for 30 minutes, so that prompt can be recognised. Never throws.
 */
export function rememberGeneratedPassword(
  path: string,
  password: string,
  username: string | null,
  saved: boolean,
): void {
  try {
    autofillNative()?.rememberGeneratedPassword(
      path,
      password,
      username,
      saved,
    );
  } catch {
    // The entry is saved either way; the save prompt then runs as for any new login.
  }
}

/** The pending record of a generated password is done with. Never throws. */
export function dropGeneratedPassword(id: string): void {
  try {
    autofillNative()?.dropGeneratedPassword(id);
  } catch {
    // It expires by itself after 30 minutes.
  }
}

/** Keeps the autofill index in step with an entry's `app:` line (null when it has none). */
export async function indexSyncEntry(
  path: string,
  appPackage: string | null,
): Promise<void> {
  try {
    await autofillNative()?.indexSyncEntry(path, appPackage);
  } catch {
    // The index is a convenience; it is rebuilt the next time the entry is read.
  }
}

/** An entry was renamed or moved, or deleted when `to` is null. */
export async function indexRenameEntry(
  from: string,
  to: string | null,
): Promise<void> {
  try {
    await autofillNative()?.indexRenameEntry(from, to);
  } catch {
    // See indexSyncEntry.
  }
}

/** Remembers the entry for an app with the app's signing certificate as it is now. */
export async function indexRemember(
  path: string,
  appPackage: string,
): Promise<void> {
  await autofillNative()?.indexRemember(path, appPackage);
}

/** Every app remembered for an entry, one item per app and entry path. */
export function indexList(): RememberedApp[] {
  try {
    return autofillNative()?.indexList() ?? [];
  } catch {
    return [];
  }
}

/** Whether Zarkey's own autofill service is the one Android uses. */
export function isAutofillEnabled(): boolean {
  try {
    return autofillNative()?.isAutofillEnabled() ?? false;
  } catch {
    return false;
  }
}

/** Opens Android's autofill service picker with Zarkey preselected. */
export function requestAutofillService(): void {
  try {
    autofillNative()?.requestAutofillService();
  } catch {
    // Nothing more can be done if the phone has no such screen.
  }
}

/** Turns Zarkey's own autofill service off. */
export function disableAutofillService(): void {
  try {
    autofillNative()?.disableAutofillService();
  } catch {
    // The switch shows the real state the next time the screen is shown.
  }
}

/** Opens Chrome; false when it is not installed. */
export function openChrome(): boolean {
  try {
    return autofillNative()?.openChrome() ?? false;
  } catch {
    return false;
  }
}

/** The installed browsers Zarkey trusts, with their autofill setting; [] when it cannot tell. */
export async function getBrowserAutofillStates(): Promise<
  BrowserAutofillState[]
> {
  try {
    return (await autofillNative()?.getBrowserAutofillStates()) ?? [];
  } catch {
    return [];
  }
}

/** Opens that browser's own autofill settings; false when it cannot. */
export function openBrowserAutofillSettings(packageName: string): boolean {
  try {
    return autofillNative()?.openBrowserAutofillSettings(packageName) ?? false;
  } catch {
    return false;
  }
}

/** Sends Zarkey to the back so the app that was in front before it returns; false if it could not. */
export function moveTaskToBack(): boolean {
  try {
    return autofillNative()?.moveTaskToBack() ?? false;
  } catch {
    return false;
  }
}

/** Shows a short Android toast; false if it could not. */
export function showToast(text: string): boolean {
  try {
    return autofillNative()?.showToast(text) ?? false;
  } catch {
    return false;
  }
}

/**
 * The request that started the running app (a login to save from another app, or a route to
 * open), once. The values of a login are only kept in memory by the caller.
 */
export function takeLaunchRequest(): LaunchRequest | null {
  try {
    const raw = autofillNative()?.takeLaunchRequest();
    if (!raw) return null;
    if (raw.kind === "route") {
      return raw.route ? { kind: "route", route: raw.route } : null;
    }
    if (!raw.path || !raw.url || !raw.password) return null;
    return {
      kind: "save",
      error:
        raw.error === "exists" || raw.error === "hasLogin"
          ? raw.error
          : "failed",
      path: raw.path,
      url: raw.url,
      appPackage: raw.appPackage ?? null,
      username: raw.username ?? null,
      password: raw.password,
    };
  } catch {
    return null;
  }
}

/** Calls `listener` when the already running app is started again with a launch request. */
export function onLaunchRequest(listener: () => void): () => void {
  try {
    const subscription = autofillNative()?.addListener(
      "onLaunchRequest",
      listener,
    );
    return () => subscription?.remove();
  } catch {
    return () => undefined;
  }
}
