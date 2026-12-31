---
title: Troubleshooting
description: Fixes for the problems people hit most often.
---

## gpg says Bad passphrase although the passphrase is right

On Ubuntu 26.04 (GnuPG 2.4.8 with libgcrypt 1.12.0), gpg-agent can reject a correct passphrase for Curve25519 keys and print:

```text title="Terminal"
gpg: public key decryption failed: Bad passphrase
```

:::note
It happens with keys that gpg created itself too, so your store and your key are fine.
:::

To fix it:

- Update libgcrypt when a fixed version ships.
- Or read the store on a system with libgcrypt 1.10 or 1.11. Ubuntu 24.04 works.

## The extension says Can't reach this relay

Check the relay address in the extension:

- It must start with `https://`. Plain `http://` works only for `localhost`.
- A port, if you give one, must be from 1 to 65535.
- The relay must answer at `/v1/info`. Open `https://relay.example.com/v1/info`, with your own address, in a browser tab.

:::caution
Use https for any relay that is not on your own machine.
:::

## The extension says Not a Zarkey relay

The address answers, but what answers is not a Zarkey relay. Check that the address points at your relay and not at another service. To run your own, see [Run the relay](/docs/self-host/run-the-relay).

## Update Zarkey, or Relay needs an update

The app, the extension and the relay each speak a protocol version, and the versions of the two sides do not overlap. Update the side the message names.

## The key of ... has expired

Zarkey does not save to a GPG key that has expired. Entries you already have still open. While a key in the store has expired, you cannot add a device either, or remove another one.

If the key is still in use, extend it on the computer that holds it. The codes below are examples from a made-up key called "Old laptop". Use the name from the message on your phone, and the codes of your own key.

**1. Find the codes of the key.** List it by its name:

```bash title="Terminal"
# Use your own key name instead of Old laptop
gpg --list-options show-unusable-subkeys --with-subkey-fingerprint \
  --list-keys "Old laptop"
```

The long code under `pub` is the key code, also called the fingerprint. Each `sub` line has its own subkey code under it:

```text title="Result"
pub   ed25519 2025-12-01 [SC] [expired: 2025-12-31]
      B13377D83829F45C80BC3FFA30B44293BA5D200E   # key code
uid           [ expired] Old laptop <old-laptop@example.com>
sub   cv25519 2025-12-01 [E] [expired: 2025-12-31]
      06D4E80BCF47AEAB72DBDE25A468E0C1DC41823C   # subkey code
```

**2. Set a new end date.** `2y` means two years from now. The first command extends the key, the second extends its subkey:

```bash title="Terminal"
# Extend the key: use your own key code
gpg --quick-set-expire B13377D83829F45C80BC3FFA30B44293BA5D200E 2y

# Extend the subkey: use your own key code, then your own subkey code
gpg --quick-set-expire B13377D83829F45C80BC3FFA30B44293BA5D200E 2y \
  06D4E80BCF47AEAB72DBDE25A468E0C1DC41823C
```

Run the second command for each subkey that has expired. Name them one by one, because `gpg` skips expired ones when you use `'*'`.

**3. Put the new copy in the store.** Run this in the store's folder, usually `~/.password-store`. The file is named after the key code:

```bash title="Terminal"
# Use your own key code in both places
gpg --armor --export-options export-minimal \
  --export B13377D83829F45C80BC3FFA30B44293BA5D200E \
  > .public-keys/B13377D83829F45C80BC3FFA30B44293BA5D200E.asc
```

Then commit the file and push.

Sync on the phone. The new date counts for the phone's own key too, without importing it again.

If the key is no longer in use, remove its device in **Settings**, **Keys**.

## The key of ... has been revoked

Zarkey does not save to a GPG key that has been revoked. Entries you already have still open. A new end date does not help, because a revoked key stays revoked. Remove it from the store:

1. On the phone, go to **Settings**, **Keys** and tap the device the message names.
2. Tap **Remove device**. Zarkey encrypts every entry again without that key.
3. If the key was revoked because someone else may have it, change the passwords it could open. Old copies of the store still open with it.

If that computer has a new key, add it after the old one is gone. In the store's folder on the computer, put the new public key in `.public-keys` and its key code on a line of its own in `.gpg-id`, then commit and push. Sync on the phone, check the fingerprint of the new key and tap **Trust**.

A phone cannot remove its own key. Do that from another device that opens the store.

## No browser request on the phone

Check three things on the phone:

- Notifications are allowed for Zarkey.
- Battery optimisation is off for Zarkey.
- The phone is online.
