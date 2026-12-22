/**
 * Imported once by the app's entry, so it has run before either root reads the store or the
 * phone key: it puts back what an interrupted replacement or key save left half done.
 */
import { recoverStore } from "@zarkey/native";
import { appPaths } from "./paths";
import { repairPhonePublicKey } from "./phone-public-key";

try {
  // Every start: it also deletes an old copy left beside a store that is there.
  recoverStore(appPaths.store);
} catch {
  // The app still starts; setup is shown when there is no store.
}
repairPhonePublicKey();
