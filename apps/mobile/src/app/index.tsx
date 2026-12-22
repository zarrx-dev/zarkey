import { isEmptyClone } from "@zarkey/native";
import { Redirect } from "expo-router";
import { VaultScreen } from "../features/vault/vault-screen";
import { directoryExists, fileExists } from "../lib/files";
import { appPaths } from "../lib/paths";

export default function Home() {
  // Setup is needed until both the store and this phone's key are there.
  if (
    !directoryExists(appPaths.store) ||
    !fileExists(appPaths.phoneSecretKey)
  ) {
    return <Redirect href="/setup" />;
  }
  // A clone of an empty remote has no store files yet, so nothing could be saved in it.
  // The .gpg-id check comes first: a normal start reads nothing else.
  if (
    !fileExists(`${appPaths.store}/.gpg-id`) &&
    isEmptyClone(appPaths.store)
  ) {
    return <Redirect href="/setup/phone-key?mode=clone" />;
  }
  return <VaultScreen />;
}
