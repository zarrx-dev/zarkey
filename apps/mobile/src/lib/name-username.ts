/** When an entry's file name can stand for its username, and when it is only a plain name. */

/** Whether a name is one Zarkey suggests for a login: `login`, `login-2`, ... */
export function isDefaultLoginName(name: string): boolean {
  return /^login(-\d+)?$/i.test(name);
}

/** Whether a whole name is an email address, which tells whose login it is. */
export function isEmailAddress(name: string): boolean {
  return /^[^\s@]+@[^\s@.]+(\.[^\s@.]+)+$/.test(name);
}

/**
 * The username of a login that has none inside: its file name, as pass users keep it. A suggested
 * name says nothing about the account, so it gives an empty string.
 */
export function usernameFromName(path: string): string {
  const name = path.split("/").at(-1) ?? "";
  return isDefaultLoginName(name) ? "" : name;
}
