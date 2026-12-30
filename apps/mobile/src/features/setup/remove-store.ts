import { removeStore } from "@zarkey/native";
import { forgetRecentFills } from "../../../modules/zarkey-keystore";
import { appPaths } from "../../lib/paths";
import { removeIfPresent, removeIncomingStores } from "./setup-files";

/**
 * Removes the store and what belonged to it, so none of it carries over to the next one. The
 * phone's keys stay. Throws, with everything else kept, when the store cannot be removed.
 */
export function removeStoreAndRemote(): void {
  removeStore(appPaths.store);
  forgetRecentFills();
  removeIfPresent(appPaths.remote);
  removeIfPresent(appPaths.trustedKeys);
  removeIfPresent(appPaths.localFolders);
  removeIfPresent(appPaths.recent);
  removeIfPresent(appPaths.gitSshKey);
  removeIfPresent(appPaths.gitHttpsToken);
  removeIncomingStores();
}
