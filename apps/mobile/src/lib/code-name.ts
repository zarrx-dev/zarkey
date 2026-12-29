/** Entry names for authenticator codes that get an entry of their own. */
import { defaultName } from "./default-name";
import { joinPath } from "./entry-type";

const UNSAFE_CHARS = /[\\/:*?"<>|]|\p{Cc}/gu;

function safePart(text: string): string {
  let flat = text.trim().replace(UNSAFE_CHARS, "_");
  while (flat.includes("..")) flat = flat.replace("..", "_");
  return flat
    .replace(/^\.+/, "")
    .replace(/[. ]+$/, "")
    .slice(0, 120);
}

/** `issuer-in-lower-case/account`, as the core names a codes-only entry. */
export function separateName(issuer: string, account: string): string {
  const site = safePart(issuer.toLowerCase());
  const user = safePart(account);
  if (site && user) return `${site}/${user}`;
  return site || user || "authenticator";
}

/**
 * With Encrypt usernames on: `issuer/login`, `login-2`, ... The account is written inside the
 * entry, so an issuer that carries it is not used as the folder either.
 */
export function privateCodeName(
  issuer: string,
  account: string,
  paths: string[],
): string {
  const site = safePart(issuer.toLowerCase());
  const user = safePart(account).toLowerCase();
  const folder =
    !site || (user !== "" && site.includes(user)) ? "authenticator" : site;
  return joinPath(folder, defaultName("login", folder, paths));
}
