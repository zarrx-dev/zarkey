import { removeStore } from "@zarkey/native";
import { forgetStore } from "../../../modules/zarkey-keystore";
import { forgetLastUsed } from "../../lib/last-used";
import { appPaths } from "../../lib/paths";
import { clearSiteIcons } from "../../lib/site-icons";
import { removeIfPresent, removeIncomingStores } from "./setup-files";

/**
 * Removes the store and what belonged to it, so none of it carries over to the next one. The
 * phone's keys stay. Throws, with everything else kept, when the store cannot be removed.
 */
export function removeStoreAndRemote(): void {
  removeStore(appPaths.store);
  forgetStore();
  removeIfPresent(appPaths.remote);
  removeIfPresent(appPaths.trustedKeys);
  removeIfPresent(appPaths.localFolders);
  removeIfPresent(appPaths.recent);
  forgetLastUsed();
  clearSiteIcons();
  removeIfPresent(appPaths.gitSshKey);
  removeIfPresent(appPaths.gitHttpsToken);
  removeIncomingStores();
}
