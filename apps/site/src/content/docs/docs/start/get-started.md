---
title: Get started
description: Install Zarkey, set up the phone with a new or an existing store, and back up your key.
---

## Install

- Android app (beta): [Google Play](https://play.google.com/store/apps/details?id=com.zarrx.zarkey).
- Browser extension: [Chrome Web Store](https://chromewebstore.google.com/detail/zarkey/fnjjlnbgbbpfpedikefkcmogidpeknbj).

Zarkey runs on Android. iOS comes later.

## Set up the phone

Open Zarkey and tap **Set up Zarkey**. On **Choose a store**, pick one:

| Option | What it is |
| --- | --- |
| **Clone a remote store** | From a git remote. |
| **Create a new store** | Empty, ready for a remote. |
| **Use a local store only** | On this phone, no git. |

The store is a `pass`-compatible GPG store. Zarkey reads and writes the `pass` format.

### Use an existing store

1. Tap **Clone a remote store**.
2. Enter the **Remote URL**.
3. Choose how the phone signs in to the git host:
   - **SSH key**: Zarkey makes a key for this phone and shows its **Public key**. Tap **Copy** or **Share**, and add the key to your git host. The phone needs to push as well as pull.
   - **HTTPS token**: enter an **Access token**. **Username** is optional; without one Zarkey sends `x-access-token`.
4. Enter a **Branch** if you need one.
5. Tap **Clone store**. When it says how many entries were cloned, tap **Continue**.

The phone now needs a key that the store encrypts to. You have two ways:

- **Use a key you already have.** Tap **Import a key instead**. Choose the key file with **Choose key file**, or switch to **Paste** and paste the armored private key. Tap **Next**, then follow the steps. Zarkey asks for a **Backup code** if the file is a password-encrypted backup, and for the **Key passphrase**. If the key has no passphrase, you set one, or tap **Continue without passphrase**. Turn **Unlock with fingerprint** on or off, then tap **Import key**.
- **Make a new key for this phone.** Fill in **Name**, **Email** (optional), **Passphrase** and **Repeat passphrase**, then tap **Create key**. The passphrase needs at least 8 characters. Then add the phone to the store, as below.

If the store does not list the phone's key yet, Zarkey opens **Add this phone to your store**:

- **Import a software key** works as above.
- **From another device** shows a QR code and an 8-digit code, and waits. On a device that already opens the store, go to **Settings**, **Keys**, **Scan a new device**. Scan the QR code, check that the 8-digit code matches, and tap **Add device**. That device re-encrypts every entry for the new key and pushes the change. This phone checks the remote every 5 seconds and finishes when the store lists its key. This option appears only when the store has a remote.

### Create a new store

1. Tap **Create a new store**.
2. Create this phone's key. The fields are the same as above.
3. On **Add a remote**, enter the **Remote URL** and the sign-in method, then tap **Connect**. Tap **Skip** to add a remote later, in **Settings**, **Store**.
4. **Your store is ready** shows the number of **Entries** and **Recipients**. Tap **Done**.

**Use a local store only** skips the remote. The phone creates its key, then the store.

### Fingerprint unlock

With **Unlock with fingerprint** on, the phone keeps your passphrase behind your fingerprint. It asks for the passphrase again every 72 hours and after the phone restarts. Change this in **Settings**, **Security**.

## Back up the key

:::caution
Zarkey cannot recover your key, your passphrase or your store. Android backup is off for Zarkey. Your git repository and your key backup are the only copies.
:::

1. Go to **Settings**, **Keys**, **Export key**. Unlock when asked.
2. Write down the backup code. It is 36 digits in groups of four.
3. Tick the box that says you wrote it down.
4. Tap **Save backup** to choose a folder, or **Share backup**.

The file is named `zarkey-key-` followed by the first 8 characters of the key's fingerprint, and ends in `.sec.pgp`. It is a password-encrypted OpenPGP message. The key inside keeps its own passphrase, so a restore needs the file, the backup code and the key passphrase.

To restore, tap **Import a key instead** where Zarkey asks you to create this phone's key, then **Choose key file**, and enter the **Backup code**.

## Next

- [Pair a browser](/docs/start/pair-a-browser)
- [Autofill on Android](/docs/start/autofill-on-android)
