import { listEntries } from "@zarkey/native";
import {
  dropGeneratedPassword,
  indexRemember,
  type UpdateGeneratedRequest,
} from "../../modules/zarkey-keystore";
import { appPaths } from "../lib/paths";
import type { useVault } from "../lib/vault";
import {
  correctedPath,
  generatedEntry,
  generatedPath,
  MAX_NAME_TRIES,
  numberedPath,
} from "./generated-entry";

type Save = ReturnType<typeof useVault>["save"];

/**
 * Save to Zarkey came for the account whose password Zarkey generated a moment ago. Instead of the
 * New entry form, the one entry is corrected in the background from public keys only: the
 * username is added and a placeholder name becomes `<site>/<username>`. If that name is taken by
 * another entry, or would change which keys can open the entry, the current name stays and only
 * the content changes. An entry that could not be saved at generation time is created now. No
 * other entry is touched. It runs in the transparent autofill activity, which closes afterwards,
 * so the screen the user came from stays in front.
 */
export async function updateGeneratedEntry(
  request: UpdateGeneratedRequest,
  save: Save,
  reload: () => void,
): Promise<void> {
  try {
    reload();
    const entry = generatedEntry(
      request.password,
      request.username,
      request.url,
      request.appPackage,
    );
    const exists = listEntries(appPaths.store).includes(request.currentPath);
    let path: string | null = null;

    if (exists) {
      const wanted = request.username
        ? correctedPath(request.currentPath, request.path, request.username)
        : null;
      if (wanted && wanted !== request.currentPath) {
        const renamed = await save(entry, wanted, request.currentPath, {
          publicKeyOnly: true,
        });
        if (renamed.ok) path = renamed.path;
        else if (renamed.reason !== "exists" && renamed.reason !== "recipients")
          return;
      }
      if (path === null) {
        const kept = await save(
          entry,
          request.currentPath,
          request.currentPath,
          { publicKeyOnly: true },
        );
        if (!kept.ok) return;
        path = kept.path;
      }
    } else {
      const base = generatedPath(request.path, request.username, new Date());
      for (
        let attempt = 1;
        attempt <= MAX_NAME_TRIES && path === null;
        attempt++
      ) {
        const result = await save(entry, numberedPath(base, attempt), null);
        if (result.ok) path = result.path;
        else if (result.reason !== "exists") return;
      }
    }
    if (path === null) return;

    if (request.appPackage) {
      try {
        await indexRemember(path, request.appPackage);
      } catch {
        // The entry is saved; it is suggested again after its next fill.
      }
    }
    dropGeneratedPassword(request.recordId);
  } catch {
    // The record stays for its 30 minutes; nothing else was changed.
  }
}
