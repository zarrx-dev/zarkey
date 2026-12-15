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
  return <VaultScreen />;
}
