# Changelog

## Unreleased

### Added

- **mobile**: Android app that reads a `pass`-compatible, GPG-encrypted git store, syncs it with git, decrypts entries only when needed and provides Android autofill.
- **extension**: Browser extension that pairs with the phone by QR code and fills a login after the phone approves it.
- **relay**: Relay server that forwards encrypted messages between the extension and the phone. It is published as a Docker image on GHCR (`ghcr.io/zarrx-dev/zarkey-relay`) for linux/amd64 and linux/arm64.
- **deploy**: Self-hosting guide and an example compose file for the relay.
- **tooling**: Contributing guide, Contributor License Agreement with a signing bot, code of conduct, issue forms and a pull request template.
