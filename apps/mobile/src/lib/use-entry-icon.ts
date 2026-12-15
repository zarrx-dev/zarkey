import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
} from "react";
import { getAppIcon } from "../../modules/zarkey-keystore";
import {
  type BrandIcon,
  brandIconForHost,
  brandsReady,
  scheduleBrandLoad,
  subscribeBrands,
} from "./brand-icons";
import { type EntryIconSource, entryHosts, entryPackage } from "./entry-icon";
import { useSettings } from "./settings";
import {
  cachedSiteIcon,
  isFetchableHost,
  reportBrokenSiteIcon,
  requestSiteIcon,
} from "./site-icons";

export type EntryIcon =
  | { kind: "app"; uri: string }
  | { kind: "image"; uri: string }
  | { kind: "brand"; icon: BrandIcon };

/** Installed-app icons by package: a file uri, or null when not installed. Lives for the session. */
const appIcons = new Map<string, string | null>();
const appLookups = new Map<string, Promise<string | null>>();

function lookupApp(packageName: string): Promise<string | null> {
  const known = appIcons.get(packageName);
  if (known !== undefined) return Promise.resolve(known);
  let pending = appLookups.get(packageName);
  if (!pending) {
    pending = getAppIcon(packageName).then((uri) => {
      appIcons.set(packageName, uri);
      appLookups.delete(packageName);
      return uri;
    });
    appLookups.set(packageName, pending);
  }
  return pending;
}

function firstBrand(hosts: string[]): BrandIcon | null {
  for (const host of hosts) {
    const found = brandIconForHost(host);
    if (found) return found;
  }
  return null;
}

/**
 * The best icon for an entry, or null for the letter tile: the installed app's icon (setting
 * "App icons"), a built-in brand icon, then the site's own icon (setting "Download site icons").
 * Brand icons and cached files show on the first render; the rest arrive without blocking it.
 */
export function useEntryIcon(source: EntryIconSource): {
  icon: EntryIcon | null;
  onBroken: () => void;
} {
  const { settings } = useSettings();
  const { path, url, app } = source;

  const packageName = useMemo(
    () => (settings.appIcons ? entryPackage({ path, url, app }) : null),
    [settings.appIcons, path, url, app],
  );
  const hosts = useMemo(() => entryHosts({ path, url }), [path, url]);
  const ready = useSyncExternalStore(subscribeBrands, brandsReady);
  useEffect(scheduleBrandLoad, []);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `ready` flips when the brand data loads
  const brand = useMemo(() => firstBrand(hosts), [hosts, ready]);
  // A site is only asked once the brand data is there to say it is not a known brand.
  const siteHost =
    settings.siteIcons && ready && !brand
      ? (hosts.find(isFetchableHost) ?? null)
      : null;

  // undefined while the app is being looked up, null when there is none.
  const [appUri, setAppUri] = useState<string | null | undefined>(() =>
    packageName ? appIcons.get(packageName) : null,
  );
  const [siteUri, setSiteUri] = useState<string | null>(() =>
    siteHost ? cachedSiteIcon(siteHost) : null,
  );

  useEffect(() => {
    if (!packageName) {
      setAppUri(null);
      return;
    }
    let live = true;
    setAppUri(appIcons.get(packageName));
    void lookupApp(packageName).then((uri) => {
      if (live) setAppUri(uri);
    });
    return () => {
      live = false;
    };
  }, [packageName]);

  const appPending = packageName !== null && appUri === undefined;
  const wantSite = siteHost !== null && !appPending && !appUri;
  useEffect(() => {
    if (!wantSite || !siteHost) {
      setSiteUri(null);
      return;
    }
    setSiteUri(cachedSiteIcon(siteHost));
    return requestSiteIcon(siteHost, setSiteUri);
  }, [wantSite, siteHost]);

  const onBroken = useCallback(() => {
    if (appUri) {
      if (packageName) appIcons.set(packageName, null);
      setAppUri(null);
    } else if (siteHost) {
      reportBrokenSiteIcon(siteHost);
      setSiteUri(null);
    }
  }, [appUri, packageName, siteHost]);

  let icon: EntryIcon | null = null;
  if (appUri) icon = { kind: "app", uri: appUri };
  else if (brand) icon = { kind: "brand", icon: brand };
  else if (wantSite && siteUri) icon = { kind: "image", uri: siteUri };
  return { icon, onBroken };
}
