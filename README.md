# Zarkey

A personal password manager where your passwords stay on your phone, not in your browser or our cloud. When a site needs a login, the browser extension asks the paired phone over an end-to-end encrypted channel, the user approves with a fingerprint, and the phone sends back just that one credential.

Website: https://zarkey.zarrx.com · Contact: zarkey@zarrx.com

## How it works

- Secrets stay in a `pass`-compatible, GPG-encrypted git repository that you own.
- The phone app reads that repository, syncs it with git and decrypts entries only when needed.
- The browser extension pairs with the phone by QR code. It can offer to save a login to the phone and generate a password. It never writes a login or password to disk.
- A relay forwards encrypted messages between the browser and the phone. It cannot read them.
- The phone also provides Android autofill for apps and browsers on the phone itself.

## Components

| Path                     | What it is                                                                                                                                    |
| ------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `core/`                  | Rust core: OpenPGP, the password store, git sync, one-time codes, password generator. `core/crates/ffi` exposes it to the app through UniFFI. |
| `apps/mobile`            | Android app (Expo and React Native) with a native Kotlin autofill service.                                                                    |
| `apps/extension`         | Browser extension (TypeScript, built with WXT).                                                                                               |
| `apps/relay`             | Relay server: Node.js with SQLite, shipped as a Docker image.                                                                                 |
| `apps/site`              | Website at zarkey.zarrx.com: home page, docs, privacy, terms and support (Astro with Starlight, static).                                      |
| `packages/protocol`      | Pairing and request/answer crypto shared by the extension, the app and the relay.                                                             |
| `packages/zarkey-native` | React Native bindings for the Rust core, generated with uniffi-bindgen-react-native.                                                          |

## Status

Early development. Android comes first; iOS comes later.

## Install

- Android app (beta): [Google Play](https://play.google.com/store/apps/details?id=com.zarrx.zarkey).
- Browser extension: [Chrome Web Store](https://chromewebstore.google.com/detail/zarkey/fnjjlnbgbbpfpedikefkcmogidpeknbj).

## Self-hosting the relay

The relay is optional to run yourself. It is a small Node.js server that stores only encrypted messages and push tokens in a SQLite file.

Image: `ghcr.io/zarrx-dev/zarkey-relay:0.2.0` (linux/amd64 and linux/arm64). To build it yourself instead: `docker build -f apps/relay/Dockerfile -t zarkey-relay .`

Copy [apps/relay/compose.example.yml](apps/relay/compose.example.yml), then:

```sh
docker compose up -d
curl http://localhost:8787/health
```

Settings (environment variables):

| Variable            | Default                       | Meaning                                       |
| ------------------- | ----------------------------- | --------------------------------------------- |
| `PORT`              | `8787`                        | Port the server listens on.                   |
| `DB_PATH`           | `/data/relay.db` in the image | SQLite file. Keep it on a volume.             |
| `LOG_LEVEL`         | `info`                        | `debug`, `info`, `warn`, `error` or `silent`. |
| `EXPO_ACCESS_TOKEN` | empty                         | Optional token for Expo push notifications.   |

Put a reverse proxy with HTTPS in front of it. The health endpoint is `GET /health`.

Each extension pairing uses the relay it was made on. To use your own relay, open the extension popup before pairing and tap the relay line under the Pair button, then enter its address. The address must be https; plain http is accepted only for localhost and 127.0.0.1. The extension checks `GET /v1/info` before it saves the address. To change the relay later, unpair and pair again. You can also build the extension with `WXT_RELAY_URL` set, which only changes the default (see below).

## Building from source

Requirements: Node.js 24, pnpm 11 (see `packageManager` in `package.json`), and the Rust toolchain in `rust-toolchain.toml` (installed by rustup). The Android app also needs the Android SDK and NDK, a JDK 17 and `cargo-ndk`.

```sh
pnpm install --frozen-lockfile
```

Relay:

```sh
pnpm --filter @zarkey/relay test
pnpm --filter @zarkey/relay run build          # bundle to apps/relay/dist/main.mjs
docker build -f apps/relay/Dockerfile -t zarkey-relay .
```

Extension:

```sh
pnpm --filter @zarkey/extension test
WXT_RELAY_URL=https://relay.example.com pnpm --filter @zarkey/extension run build
```

The result is in `apps/extension/.output`. `build:firefox` builds for Firefox (Manifest V3, Firefox 140 or newer).

Store builds (Chrome Web Store, Firefox Add-ons) leave out the self-hosted update address. `ZARKEY_EXT_TARGET=store` selects them, and these scripts set it:

```sh
pnpm --filter @zarkey/extension run zip:store           # .output/zarkey-<version>-chrome.zip
pnpm --filter @zarkey/extension run zip:store:firefox   # .output/zarkey-<version>-firefox.zip and -sources.zip
```

The sources zip is for Firefox review. Unpack it, run `pnpm install --frozen-lockfile --filter @zarkey/extension...`, then `pnpm --filter @zarkey/extension run build:store:firefox` to rebuild the same extension.

Rust core:

```sh
cargo test --workspace
```

Android app:

```sh
pnpm native:build                              # builds the Rust core for arm64 and generates the bindings
cd apps/mobile
pnpm exec expo prebuild --platform android --clean
cd android && ./gradlew assembleRelease
```

The build needs your own `google-services.json` in `apps/mobile/` (it is not in the repository), and push notifications need your own Firebase and Expo project. The app ID and Expo project default to the official ones. Set these before `expo prebuild` to use your own:

| Variable                | Meaning                                                                |
| ----------------------- | ---------------------------------------------------------------------- |
| `ZARKEY_APP_ID`         | Android package name and iOS bundle ID. Development builds add `.dev`. |
| `ZARKEY_EXPO_OWNER`     | Your Expo account or organization.                                     |
| `ZARKEY_EAS_PROJECT_ID` | Your Expo project ID.                                                  |

Set `APP_VARIANT=development` to build the "Zarkey (Dev)" variant, which installs next to the normal app. The full guide, with Firebase, Expo and signing, is [Build your own app](https://zarkey.zarrx.com/docs/self-host/build-your-own-app). The published app already works with your own relay, notifications included.

Lint and format with `pnpm lint` (Biome).

## Contributing

Contributions are welcome. Read [CONTRIBUTING.md](CONTRIBUTING.md) for the setup, the checks and the commit format. Contributors sign the [Contributor License Agreement](CLA.md) once, on their first pull request.

## Code of conduct

This project follows the [Contributor Covenant](CODE_OF_CONDUCT.md).

## Security

To report a vulnerability, see [SECURITY.md](SECURITY.md).

## License

[GNU AGPL v3](LICENSE) (AGPL-3.0-only), with an [additional permission](LICENSE-EXCEPTION.md) for the Google libraries in the Android app.
