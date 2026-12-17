---
title: Pair a browser
description: Pair the browser extension with your phone, set when the pairing ends, and see how a sign-in works.
---

## Pair

1. In the extension popup, click **Pair with your phone**. The popup shows a QR code and a code under **Scan with Zarkey on your phone**.
2. On the phone, go to **Settings**, **Paired browsers**, and tap **Pair a browser**. Scan the QR code.
3. The phone shows the browser's name and a code. Check that the code matches the one in the popup, then tap **Pair**. The phone asks for permission to show notifications.
4. On the **Paired** screen, set a **Name** and choose **Unpair after**. Tap **Done**.

The QR code works for 5 minutes.

To use your own relay, set it before you pair. See [Run the relay](/docs/self-host/run-the-relay/).

A browser can pair with more than one phone. In the popup, open the settings button at the bottom and tap **Pair another phone**. Pick the phone to ask from the bottom of the popup.

## How long a pairing lasts

**Unpair after** offers 30 min, 1 hour, 1 day, 1 week and Never. The default is 1 week. When the end time passes, the relay removes the pairing and the browser forgets the phone. With Never, the pairing lasts until you unpair.

The list under **Paired browsers** shows how long each pairing has left.

## Change the end time

1. On the phone, go to **Settings**, **Paired browsers** and tap the browser.
2. Tap **Ends**.
3. Choose a new time in **Change end time**, then tap **Save**.

Only the phone can change the end time.

## Unpair

- On the phone: open the browser under **Paired browsers**, tap **Remove**, then **Remove browser**.
- In the browser: open the popup settings and tap **Unpair** next to the phone.

Either side tells the relay. If the relay cannot be reached, the phone says so, and the pairing is removed on the phone anyway.

## What a sign-in looks like

1. Open a page with a login form and click the Zarkey button in the toolbar. The popup shows the site and **Fill from phone**. Click it.
2. The popup shows a two-digit number, for example **Tap 42 on your phone**. A bar counts down the 60 seconds the request lasts.
3. The phone shows a **Sign-in request** notification with **Open** and **Deny**. Open it. The screen shows the site, the browser's name and a countdown.
4. Tap the same number on the phone. It shows three. A wrong number denies the request. **Deny** also denies it.
5. Under **Send which account?**, tap the login. Logins for the site come first, the last used one at the top. **Search** finds any other entry.
6. Confirm with your fingerprint, or your passphrase if the phone asks. If the app is already unlocked, it does not ask again.
7. The phone shows **Sent to** the browser. The popup fills the page and shows **Filled**.

If nobody answers in 60 seconds, the popup shows **Timed out** with **Try again**. If you deny, it shows **Denied on the phone**.

### Other pages

- **Sign-up page:** click **Create login with phone**. After the number, the phone shows **Save this new login**: the **Username**, where it is **Saved as**, and a generated password with **Options** and **Regenerate**. Tap **Save and send**. The phone saves the entry, then sends it. The popup shows **Login created**.
- **Code page:** click **Fill code from phone**. The phone asks **Send which code?**. Entries without a one-time code show **No code**. The popup shows **Code filled**.
- **Username first:** some sites ask for the username or email on one page and the password on the next. The popup fills the first and keeps the password in memory, for up to 2 minutes, for the next page of the same site.

If no request reaches the phone, see [Troubleshooting](/docs/reference/troubleshooting/).
