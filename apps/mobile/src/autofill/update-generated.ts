import { listEntries } from "@zarkey/native";
import {
  dropGeneratedPassword,
  indexRemember,
  showToast,
  type UpdateGeneratedRequest,
} from "../../modules/zarkey-keystore";
import { encryptNamesEnabled } from "../lib/encrypt-names";
import { isDefaultLoginName } from "../lib/name-username";
import { appPaths } from "../lib/paths";
import { defaultLoginPath, namedLoginEntry } from "../lib/save-request";
import type { useVault } from "../lib/vault";
import {
  correctedPath,
  generatedEntry,
  generatedPath,
  MAX_NAME_TRIES,
  numberedPath,
} from "./generated-entry";
import type { SaveLoginFailure } from "./save-login";

type Save = ReturnType<typeof useVault>["save"];

/**
 * Save to Zarkey came for the account whose password Zarkey generated a moment ago. Instead of the
 * New entry form, the one entry is corrected in the background from public keys only: the
 * username is added and a placeholder name becomes `<site>/<username>`. If that name is taken by
 * another entry, or would change which keys can open the entry, the current name stays and only
 * the content changes. With Encrypt usernames on, or for an entry under a suggested name, the
 * name always stays and the username goes inside. An entry that could not be saved at generation
 * time is created now. No other entry is touched. It runs in the transparent autofill activity,
 * which closes afterwards, so the screen the user came from stays in front.
 *
 * Returns null when the caller only has to close. If the password is not in the vault and cannot be
 * saved, the pending record is dropped and the reason is returned, so the caller opens the form.
 * If it is already saved and only the username cannot be added, a toast says so and the record
 * stays for the next save prompt.
 */
export async function updateGeneratedEntry(
  request: UpdateGeneratedRequest,
  save: Save,
  reload: () => void,
): Promise<SaveLoginFailure | null> {
  // False until the store is listed: until then the password counts as not saved.
  let exists = false;
  const failed = (failure: SaveLoginFailure): SaveLoginFailure | null => {
    // The form would make a second login for an account that already has this password.
    if (exists) {
      if (request.username?.trim()) showToast("Could not add the username");
      return null;
    }
    // The form saves the login, so a later save prompt must not create it again.
    dropGeneratedPassword(request.recordId);
    return failure;
  };

  try {
    reload();
    const encrypt = encryptNamesEnabled();
    const stored = listEntries(appPaths.store);
    exists = stored.includes(request.currentPath);
    // The setting may have changed since the entry was named, so its own name counts too.
    const keepName =
      encrypt ||
      (exists &&
        isDefaultLoginName(request.currentPath.split("/").at(-1) ?? ""));
    const entry = keepName
      ? namedLoginEntry(
          request.password,
          request.username ?? "",
          request.url,
          request.appPackage,
        )
      : generatedEntry(
          request.password,
          request.username,
          request.url,
          request.appPackage,
        );
    let path: string | null = null;

    if (exists) {
      const wanted =
        !keepName && request.username
          ? correctedPath(request.currentPath, request.path, request.username)
          : null;
      if (wanted && wanted !== request.currentPath) {
        const renamed = await save(entry, wanted, request.currentPath, {
          publicKeyOnly: true,
        });
        if (renamed.ok) path = renamed.path;
        else if (renamed.reason !== "exists" && renamed.reason !== "recipients")
          return failed("failed");
      }
      // With the name kept and no username there is nothing to add inside.
      if (keepName && !request.username?.trim()) path = request.currentPath;
      if (path === null) {
        const kept = await save(
          entry,
          request.currentPath,
          request.currentPath,
          { publicKeyOnly: true },
        );
        if (!kept.ok) return failed("failed");
        path = kept.path;
      }
    } else {
      const base = generatedPath(request.path, request.username, new Date());
      const taken = [...stored];
      for (
        let attempt = 1;
        attempt <= MAX_NAME_TRIES && path === null;
        attempt++
      ) {
        const next = encrypt
          ? defaultLoginPath(request.path, taken)
          : numberedPath(base, attempt);
        const result = await save(entry, next, null);
        if (result.ok) path = result.path;
        else if (result.reason !== "exists") return failed("failed");
        else taken.push(next);
      }
    }
    if (path === null) return failed("exists");

    if (request.appPackage) {
      try {
        await indexRemember(path, request.appPackage);
      } catch {
        // The entry is saved; it is suggested again after its next fill.
      }
    }
    dropGeneratedPassword(request.recordId);
    return null;
  } catch {
    return failed("failed");
  }
}
