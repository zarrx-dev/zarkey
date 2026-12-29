# Contributing to Zarkey

Zarkey is a personal password manager where the phone is the only place secrets live.

Thank you for helping. Please read this page before you open a pull request.

## Repository layout

| Path                     | What it is                                                                                                                   |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------------------- |
| `core/`                  | Rust crates: `core/crates/core` (OpenPGP, password store, git sync, one-time codes) and `core/crates/ffi` (UniFFI bindings). |
| `apps/mobile`            | Android app (Expo and React Native) with a Kotlin autofill module in `apps/mobile/modules`.                                  |
| `apps/extension`         | Browser extension, built with WXT.                                                                                           |
| `apps/relay`             | Node.js relay with SQLite, shipped as a Docker image.                                                                        |
| `packages/protocol`      | Pairing and request/answer messages shared by the extension, the app and the relay.                                          |
| `packages/zarkey-native` | React Native bindings for the Rust core.                                                                                     |

## Prerequisites

- Node.js 24.
- pnpm 11 (the exact version is in `packageManager` in `package.json`).
- Rust, through [rustup](https://rustup.rs). The toolchain, components and Android targets are pinned in `rust-toolchain.toml` and install on first use.
- For the Android app only: the Android SDK and NDK, JDK 17 and `cargo-ndk`.
- For the Android app only: the build needs your own `google-services.json` in `apps/mobile/` (gitignored), and notifications need your own Firebase and Expo project. See [Build your own app](https://zarkey.zarrx.com/docs/self-host/build-your-own-app).

## Set up

```sh
pnpm install --frozen-lockfile
```

## Build, test and lint

Run the checks for the part you changed.

Lint and format the whole repository with Biome:

```sh
pnpm lint
```

Rust core:

```sh
cargo test --workspace
cargo fmt --all --check
cargo clippy --workspace
```

Protocol package:

```sh
pnpm --filter @zarkey/protocol test
```

Relay:

```sh
pnpm --filter @zarkey/relay test
pnpm --filter @zarkey/relay run build
```

Browser extension:

```sh
pnpm --filter @zarkey/extension test
pnpm --filter @zarkey/extension run dev        # development build with reload
WXT_RELAY_URL=https://relay.example.com pnpm --filter @zarkey/extension run build
```

Use `build:firefox` to build for Firefox. `test:e2e` runs the browser end-to-end test.

Android app:

```sh
pnpm native:build                              # builds the Rust core and generates the bindings
pnpm --filter mobile run typecheck
pnpm mobile:android                            # builds and runs on a connected device
```

Set `APP_VARIANT=development` to build the "Zarkey (Dev)" variant, which installs next to the normal app. See the README for a release build.

Pull requests run these checks automatically (Biome, the JavaScript tests, typechecks and builds, and the Rust format, clippy and test checks).

## Making a change

- Branch from `dev` and open your pull request into `dev`. `main` holds the released code.
- Keep one change per pull request. Small pull requests get reviewed faster.
- Open an issue first for a large change or a new feature, so we can agree on it before you write code.
- Add or update tests for the behaviour you change.
- Tests and Biome must pass. Do not add ESLint or Prettier; Biome is the only linter and formatter.
- Pin exact dependency versions. Do not add a dependency without a reason.
- Never commit secrets, keys or real password data.
- Add a line to `CHANGELOG.md` under `Unreleased` for any change a user or a deployer will notice.

## Commit messages

Use [Conventional Commits](https://www.conventionalcommits.org): `type(scope): message`.

```text
feat(extension): show the paired phone name
fix(relay): close idle sockets
docs: explain relay settings
```

Common types: `feat`, `fix`, `docs`, `refactor`, `test`, `perf`, `ci`, `chore`. The pull request title follows the same format.

## Contributor License Agreement

On your first pull request, a bot asks you to sign the [Contributor License Agreement](CLA.md) by posting a comment. You sign once, and it covers all your future contributions.

You keep the copyright in your work. Your contribution is published under AGPL-3.0-only, the licence of this project. The agreement also lets the maintainer license your contribution under other terms.

## Security issues

Do not report vulnerabilities in public issues or pull requests. Follow [SECURITY.md](SECURITY.md).

## Code of conduct

Everyone taking part must follow the [Code of Conduct](CODE_OF_CONDUCT.md).
