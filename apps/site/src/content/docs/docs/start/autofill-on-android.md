---
title: Autofill on Android
description: Fill logins and one-time codes in apps and browsers on the phone itself.
---

Autofill works on the phone without the relay. It works offline.

## Turn it on

1. Go to **Settings**, **Autofill**.
2. Turn on **Use Zarkey for autofill**. Android opens its autofill service picker with Zarkey selected. Confirm.
3. For Chrome, tap **Chrome**. It opens Chrome, which has its own switch to turn on.

Turn the same switch off to stop using Zarkey for autofill.

## Fill a login

Tap a username or password field in an app or in a browser. Zarkey offers:

- Entries for that site or app. Each shows its name and folder.
- **Search Zarkey**, to pick any entry.
- **Generate password**, on a new-password screen.
- **One-time code**, on a code screen, after you filled an entry that has a code.

Tap an entry. Zarkey asks for your fingerprint or passphrase, decrypts that one entry and fills it.

## Match a site

Zarkey matches by name. Put each login in a folder named after its site, for example `github.com/work`. Subdomains match, so an entry under `google.com` is offered on `accounts.google.com`.

The web address is trusted only from these browsers: Chrome, Brave, Firefox, Edge, Samsung Internet, Vivaldi and DuckDuckGo. In any other browser, use **Search Zarkey**.

## Match an app

An app has no web address. The first time, tap **Search Zarkey**, pick the entry and unlock. Zarkey remembers the app by adding an `app:` line to that entry and saving it. After that, the entry is offered in that app.

**Remembered apps**, in **Settings**, **Autofill**, lists them. Tap an app, then **Forget**. Unlock when asked. Zarkey removes the `app:` line.

## Generate a password

On a new-password screen, tap **Generate password**, then **Use password**. Zarkey saves the new entry at once, named after the site or app and the username you typed, and fills the password. Saving this way needs no unlock.

## Save new logins

With **Offer to save new logins** on, Android asks to save a login after you sign in to a site or app. Accept. Zarkey saves it in the background and shows **Saved to Zarkey**.
