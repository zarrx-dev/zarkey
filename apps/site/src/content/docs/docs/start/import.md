---
title: Import from another app
description: Bring logins from another password manager and codes from an authenticator app into Zarkey on Android.
---

Zarkey imports passwords from another password manager and one-time codes from an authenticator app. It reads a CSV, or the app's password-protected export if it has one. Everything is encrypted on the phone.

:::caution
A CSV or an export without a password holds your passwords or codes in plain text. Use the app's password-protected export when it has one. Delete the file when the import is done, and delete any copy you made in Downloads, in cloud storage or in email.
:::

## Start an import

Go to **Settings**, **Import**. On an empty vault, tap **Import**. Pick one:

| Option | What it is |
| --- | --- |
| **Password file** | A CSV or protected export from a password manager. |
| **Authenticator app** | **Scan QR code** or **Choose export file**. |

## Password file

Make the export on the other app, then tap **Password file** and choose the file. If the file has a password, Zarkey asks for it. The password is used on the phone to open the file and is never stored.

Zarkey reads the header row to find out which app wrote the file. It recognises:

- Chrome and Google Password Manager
- Bitwarden
- 1Password
- LastPass
- Apple Passwords
- Firefox
- Proton Pass

Zarkey keeps the whole entry: password, username, URL, notes, one-time code secrets and extra fields. An entry is named after the site and the username, for example `github.com/alice`.

### Chrome and Google Password Manager

1. On a computer, open Chrome. Open the menu, then **Passwords and autofill**, then **Google Password Manager**.
2. Open **Settings**.
3. Next to **Export Passwords**, select **Download file**.

If these steps have changed, see [Chrome's help on exporting](https://support.google.com/chrome/answer/95606).

### Bitwarden

1. In the web vault, go to **Settings**, **Export**.
2. Under **Export from**, choose **My vault**. Set the file format to **.csv**.
3. Select **Export** and confirm with your master password.

The CSV leaves out cards, identities, passkeys and SSH keys.

If these steps have changed, see [Bitwarden's help on exporting](https://bitwarden.com/help/export-your-data/).

### 1Password

1. In the 1Password 8 desktop app, choose **File**, **Export** on a Mac. On Windows and Linux, use the menu at the top of the sidebar, then **Export**.
2. Choose the account and enter your password.
3. Choose **CSV** and export.

The 1Password mobile apps have no CSV export. The CSV holds Login and Password items only, and it leaves out custom fields.

If these steps have changed, see [1Password's help on exporting](https://support.1password.com/export/).

### LastPass

1. In the LastPass web vault, open **Advanced Options**, then **Export**.
2. LastPass sends a verification email. Open it and select **Continue export**.
3. Go back to **Advanced Options**, **Export**, and enter your password to download the file.

The export has no attachments and no one-time codes. A managed account may have export turned off.

If these steps have changed, see [LastPass's help on exporting](https://support.lastpass.com/help/export-your-passwords-and-secure-notes-lp040004).

### Apple Passwords

1. On a Mac, open the Passwords app.
2. Choose **File**, **Export All Passwords to File**.
3. Click **Export Passwords** and choose where to save the CSV file.

Wi-Fi passwords and passwords shared with a group are not exported.

If these steps have changed, see [Apple's help on exporting](https://support.apple.com/guide/passwords/export-passwords-mchl35b12625/mac).

### Firefox

1. Open the menu, then **Passwords** (also called **Logins and Passwords**). It opens `about:logins`.
2. Open the three-dot menu at the top right and choose **Export Logins** (or **Export Passwords**).
3. Confirm the warning and save the `.csv` file.

If these steps have changed, see [Firefox's help on exporting](https://support.mozilla.org/en-US/kb/export-login-data-firefox).

### Proton Pass

1. In the Proton Pass web app, browser extension or desktop app, open **Settings** (the gear icon, or the menu in the extension and desktop app).
2. Open the **Export** tab.
3. Choose the encrypted export and set a password. A **CSV** export also works.
4. In Zarkey, tap **Password file**, choose the file and enter the file password.

Use the encrypted export if you can. A CSV leaves a plain copy of your passwords and drops custom fields.

The mobile apps cannot export. Zarkey imports logins only, so notes, aliases, cards and identities are left out.

If these steps have changed, see [Proton Pass's help on exporting](https://proton.me/support/pass-export).

## Authenticator app

Tap **Authenticator app**, then:

- **Scan QR code** opens the camera. It stays open for several QR codes. Tap **Done** when you have scanned them all.
- **Choose export file** takes a file from your phone.

### Google Authenticator

1. In Google Authenticator, open the menu and tap **Transfer codes**, then **Export codes**. Older versions say **Transfer accounts** and **Export accounts**. Unlock when asked.
2. Select the accounts to move and tap **Next**. With many accounts, the app shows more than one QR code.
3. In Zarkey, tap **Scan QR code** and scan each QR code. Tap **Done**.

If these steps have changed, see [Google Authenticator's help on exporting](https://support.google.com/accounts/answer/1066447).

### Aegis

1. In Aegis, open **Settings**, then **Import & Export**, then **Export**.
2. Choose the Aegis JSON format. Keep **Encrypt the vault** on if you like. Save the file to your phone.
3. In Zarkey, tap **Choose export file**. For an encrypted file, enter the password you set in Aegis.

Zarkey takes the issuer, account and code settings of each entry. Aegis icons, groups and notes are not imported.

If these steps have changed, see [Aegis's help on exporting](https://github.com/beemdevelopment/Aegis/blob/master/FAQ.md).

### 2FAS

1. In the 2FAS app, open **Settings**, then **2FAS Backup**, then **Export**.
2. Export and save the `.2fas` file to your phone. A password is fine.
3. In Zarkey, tap **Choose export file**. For a protected file, enter its password.

Zarkey leaves out Steam codes and other code types it cannot use. The Done screen says how many were left out.

If these steps have changed, see [2FAS's help on exporting](https://2fas.com/support/2fas-auth-mobile-app/i-want-to-move-copy-transfer-tokens-codes-between-ios-and-android/).

### Where a code goes

Zarkey puts a code on the login with the same site and account. If no login fits, it makes a codes-only entry. If several logins fit, **Review codes** lists them under **Choose**. Tap one, then pick the login with **Attach**, or pick **Separate entry** and tap **Keep separate**.

Then tap the **Import** button, which shows the number of codes.

## Entries you already have

When an imported entry is already in the store, Zarkey compares them. It needs your fingerprint or passphrase for this, because it reads your entries. The preview then shows:

- **Already in store**: the same entry, so Zarkey skips it.
- **Merged**: the file has fields the store does not, so Zarkey adds them.
- **Conflicts**: both have a different value for the same field.

Tap **Review conflicts**. For each entry, choose **Current** to keep what is in the store or **Imported** to use the file. **Keep all current** and **Use all imported** set every entry at once.

Tap **Import**. Zarkey encrypts the entries on the phone and saves them as one change. If the store has a remote, it pushes the change.

## Delete the file

When the import ends, the Done screen shows how many entries were added. It also offers **Delete file**. Tap it. If Zarkey cannot delete the file, delete it in your Files app.

## If the file is not recognised

**File not recognised** means Zarkey could not read the file. Check these:

- The app is not on the lists above. Zarkey cannot import from it. Export to a CSV in the format of one of the listed apps, or add the entries by hand.
- The header row was edited. Zarkey finds the app from the column names in the first row, so export the file again and import it without changes.
- The file is not a CSV, a Proton Pass export, an Aegis JSON or a 2FAS file.

Tap **Choose another file** to try again.
