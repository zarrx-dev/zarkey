interface Brand {
  brand: string;
  version: string;
}

const KNOWN = ["Brave", "Google Chrome", "Microsoft Edge", "Opera", "Vivaldi"];

const PLATFORMS: Record<string, string> = {
  Linux: "Linux",
  Windows: "Windows",
  macOS: "macOS",
  Android: "Android",
  "Chrome OS": "ChromeOS",
  ChromeOS: "ChromeOS",
};

/** "Brave on Linux", or just "Chromium" when nothing better is known. */
export function browserNameFrom(
  brands: readonly Brand[] | undefined,
  platform: string | undefined,
): string {
  const names = (brands ?? []).map((b) => b.brand);
  const brand = KNOWN.find((k) => names.includes(k)) ?? "Chromium";
  const os = platform ? PLATFORMS[platform] : undefined;
  return os ? `${brand} on ${os}` : brand;
}

interface UserAgentData {
  brands?: Brand[];
  platform?: string;
}

export interface ClientInfoInput {
  browser?: string;
  browserVersion?: string;
  extensionVersion?: string;
}

const SHORT_NAMES: Record<string, string> = {
  "Google Chrome": "Chrome",
  "Microsoft Edge": "Edge",
};

/** "158.0.7000.1" becomes "158.0"; a bare major stays as it is. Empty when it is not a version. */
function majorMinor(version: string | undefined): string {
  const m = /^(\d+)(?:\.(\d+))?/.exec(version?.trim() ?? "");
  if (!m) {
    return "";
  }
  return m[2] === undefined ? m[1] : `${m[1]}.${m[2]}`;
}

const UA_PATTERNS: [string, RegExp][] = [
  ["Brave", /\bBrave\/([\d.]+)/],
  ["Edge", /\bEdg\/([\d.]+)/],
  ["Opera", /\bOPR\/([\d.]+)/],
  ["Vivaldi", /\bVivaldi\/([\d.]+)/],
  ["Chrome", /\bChrome\/([\d.]+)/],
];

/**
 * The browser name and its major.minor version from the brand list, else from the
 * user-agent string. Fields that are unknown are left out. Nothing else is read.
 */
export function clientInfoFrom(
  brands: readonly Brand[] | undefined,
  userAgent: string | undefined,
  extensionVersion: string | undefined,
): ClientInfoInput {
  const out: ClientInfoInput = {};
  const list = brands ?? [];
  const known = KNOWN.find((k) => list.some((b) => b.brand === k));
  const chosen =
    known !== undefined
      ? list.find((b) => b.brand === known)
      : list.find((b) => b.brand === "Chromium");
  if (chosen) {
    out.browser = SHORT_NAMES[chosen.brand] ?? chosen.brand;
    const version = majorMinor(chosen.version);
    if (version) {
      out.browserVersion = version;
    }
  } else if (userAgent) {
    for (const [name, pattern] of UA_PATTERNS) {
      const m = pattern.exec(userAgent);
      if (m) {
        out.browser = name;
        const version = majorMinor(m[1]);
        if (version) {
          out.browserVersion = version;
        }
        break;
      }
    }
  }
  // Brave reports its Chromium major (e.g. 143) as the brand version, not its own
  // 1.x version; a Chromium number next to "Brave" would be wrong, so drop it.
  if (
    out.browser === "Brave" &&
    out.browserVersion &&
    Number.parseInt(out.browserVersion, 10) >= 100
  ) {
    delete out.browserVersion;
  }
  const ext = extensionVersion?.trim();
  if (ext) {
    out.extensionVersion = ext;
  }
  return out;
}

export function detectClientInfo(): ClientInfoInput {
  const data = (navigator as Navigator & { userAgentData?: UserAgentData })
    .userAgentData;
  let extensionVersion: string | undefined;
  try {
    extensionVersion = chrome.runtime.getManifest().version;
  } catch {
    extensionVersion = undefined;
  }
  return clientInfoFrom(data?.brands, navigator.userAgent, extensionVersion);
}

export function detectBrowserName(): string {
  const data = (navigator as Navigator & { userAgentData?: UserAgentData })
    .userAgentData;
  return browserNameFrom(data?.brands, data?.platform);
}
