import {
  indexRemember,
  type SaveLoginRequest,
  showToast,
} from "../../modules/zarkey-keystore";
import {
  entryFromForm,
  formFromSave,
  pathOf,
  storedPaths,
} from "../features/vault/edit-screen";
import { encryptNamesEnabled } from "../lib/encrypt-names";
import { mayHoldLogin } from "../lib/save-request";
import type { SaveResult, useVault } from "../lib/vault";

type Save = ReturnType<typeof useVault>["save"];

/** Why a login could not be saved in the background: the form then opens with this shown. */
export type SaveLoginFailure = "exists" | "hasLogin" | "failed";

/**
 * Save to Zarkey came for a login typed into another app. The entry is built exactly as the
 * prefilled New entry form would save it, and saved from public keys only, with no unlock and no
 * form. The app is then remembered for it and a short toast says it is saved; the caller (the
 * transparent autofill activity) then closes, so the user stays in the app. Returns null when
 * saved, otherwise why not: nothing was written and the caller opens the form so nothing is lost.
 */
export async function saveLoginInBackground(
  request: SaveLoginRequest,
  save: Save,
): Promise<SaveLoginFailure | null> {
  let result: SaveResult;
  try {
    // Saved unseen, this could become a second login for an account the site already has.
    if (
      mayHoldLogin(
        request.path,
        request.username,
        storedPaths(),
        encryptNamesEnabled(),
      )
    ) {
      return "hasLogin";
    }
    const form = formFromSave(request);
    result = await save(entryFromForm(form), pathOf(form), null);
  } catch {
    return "failed";
  }
  if (!result.ok) return result.reason === "exists" ? "exists" : "failed";
  if (request.appPackage) {
    try {
      await indexRemember(result.path, request.appPackage);
    } catch {
      // The entry is saved; it is suggested again after its next fill.
    }
  }
  showToast("Saved to Zarkey");
  return null;
}
