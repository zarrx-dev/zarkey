import { Paths } from "expo-file-system";

/** Turns a file:// URI from expo-file-system into a plain path for the Rust core. */
export function toPath(uri: string): string {
  const path = decodeURIComponent(uri.replace(/^file:\/\//, ""));
  return path.endsWith("/") ? path.slice(0, -1) : path;
}

const filesDir = toPath(Paths.document.uri);

/**
 * Where Zarkey keeps its data, all inside the app's private files directory.
 * Every feature reads these; never build these paths by hand elsewhere.
 */
export const appPaths = {
  filesDir,
  /** The pass store (git working tree when remote). */
  store: `${filesDir}/store`,
  /** App settings JSON, read and written through the Rust core. */
  settings: `${filesDir}/settings.json`,
  /** Site icons downloaded from the sites themselves; deleted when the setting is turned off. */
  icons: `${filesDir}/icons`,
  /** This phone's OpenPGP secret key, armored, protected by its passphrase. */
  phoneSecretKey: `${filesDir}/keys/phone-secret.asc`,
  /** This phone's OpenPGP public key, armored. */
  phonePublicKey: `${filesDir}/keys/phone-public.asc`,
  /**
   * Other secret keys imported onto this phone, one armored file per key named by its
   * fingerprint, kept like the phone key (same folder, same protection, same passphrase).
   */
  otherKeysDir: `${filesDir}/keys/other`,
  /**
   * List of those keys as JSON:
   * `[{ "fingerprint", "userId", "importedAt", "publicKey" }]`.
   */
  otherKeysIndex: `${filesDir}/keys/other-keys.json`,
  /** OpenSSH private key used for git over SSH. */
  gitSshKey: `${filesDir}/keys/git-ed25519`,
  /** HTTPS git token (private app file, like the SSH key; read on every sync without a prompt). */
  gitHttpsToken: `${filesDir}/keys/git-https-token`,
  /**
   * Remote description as JSON, absent for a local-only store:
   * `{ "url": string, "auth": "ssh" | "https", "username"?: string, "branch"?: string }`.
   */
  remote: `${filesDir}/remote.json`,
  /**
   * Paired browsers as JSON (see lib/browsers.ts). Their secrets are wrapped with the Keystore,
   * so the file holds nothing that opens a request by itself.
   */
  browsers: `${filesDir}/browsers.json`,
  /** Ended timed pairings as JSON, newest first (see lib/browser-history.ts); no secrets. */
  browserHistory: `${filesDir}/browser-history.json`,
  /** The entry path last sent to each site, as JSON `{ "<host>": "<entry path>" }` (paths only). */
  lastUsed: `${filesDir}/last-used.json`,
  /** Empty folders as a JSON list of paths; outside the store, so none syncs before it holds an entry. */
  localFolders: `${filesDir}/local-folders.json`,
  /** Recently opened entries as a JSON list of paths, newest first (paths only). */
  recent: `${filesDir}/recent.json`,
  /** Empty marker: "Recently used" is switched off. */
  recentOff: `${filesDir}/recent-off.flag`,
  /** Empty marker: "Encrypt usernames" is switched on. */
  encryptNames: `${filesDir}/encrypt-names.flag`,
  /**
   * Recipient keys this phone trusts, as JSON `{ "fingerprints": string[], "firstSeen": { "<fingerprint>": ms } }`.
   * Kept outside the store so a push to the remote cannot change it.
   */
  trustedKeys: `${filesDir}/trusted-keys.json`,
  /** Empty marker: the remembered passphrase was deleted (period ended) and not yet typed again. */
  passphraseRequired: `${filesDir}/passphrase-required.flag`,
  appUpdate: `${filesDir}/app-update.json`,
  /** What was chosen on the vault's autofill cards, as JSON (see lib/autofill-card.ts). */
  autofillCard: `${filesDir}/autofill-card.json`,
} as const;

/** Start of the name of a folder a store is cloned into before it takes the store's place. */
export const INCOMING_STORE_PREFIX = "store-incoming-";

/** A new folder next to the store for one clone. */
export function incomingStorePath(): string {
  return `${filesDir}/${INCOMING_STORE_PREFIX}${Date.now()}`;
}

/** Keystore alias of the remembered phone key passphrase. */
export const PASSPHRASE_ALIAS = "phone-key-passphrase";
