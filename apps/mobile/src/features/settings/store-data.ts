import { currentBranch } from "@zarkey/native";
import { File } from "expo-file-system";
import { appPaths } from "../../lib/paths";

export type RemoteInfo = {
  url: string;
  /** "SSH key" or "HTTPS token". */
  auth: string;
  branch: string;
};

function fileOf(path: string): File {
  return new File(`file://${path}`);
}

function text(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() !== ""
    ? value.trim()
    : undefined;
}

/** Reads remote.json; the field names are read leniently because setup writes the file. */
export function readRemote(): RemoteInfo | null {
  try {
    const file = fileOf(appPaths.remote);
    if (!file.exists) return null;
    const json: unknown = JSON.parse(file.textSync());
    if (typeof json !== "object" || json === null) return null;
    const record = json as Record<string, unknown>;
    const url = text(record.url) ?? text(record.remoteUrl);
    if (!url) return null;
    const kind = (
      text(record.auth) ??
      text(record.authKind) ??
      text(record.kind) ??
      ""
    ).toLowerCase();
    const https = kind.includes("http") || url.startsWith("http");
    return {
      url,
      auth: https ? "HTTPS token" : "SSH key",
      branch: currentBranch(appPaths.store) ?? "",
    };
  } catch {
    return null;
  }
}

/** This phone's armored secret key, or null when there is none. */
export function readSecretKey(): string | null {
  try {
    const file = fileOf(appPaths.phoneSecretKey);
    return file.exists ? file.textSync() : null;
  } catch {
    return null;
  }
}

/** Page where a deploy key is removed, from a git remote URL; null when unknown. */
export function deployKeysUrl(remoteUrl: string): string | null {
  const ssh = /^(?:ssh:\/\/)?git@([^:/]+)[:/](.+?)(?:\.git)?$/.exec(remoteUrl);
  const https = /^https?:\/\/([^/]+)\/(.+?)(?:\.git)?$/.exec(remoteUrl);
  const match = ssh ?? https;
  if (!match) return null;
  const [, host, path] = match;
  if (host === "github.com") {
    return `https://github.com/${path}/settings/keys`;
  }
  return `https://${host}/`;
}
