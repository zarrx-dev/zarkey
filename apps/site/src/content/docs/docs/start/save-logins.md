---
title: Save logins from the browser
description: Save a login you typed in the browser to your phone, generate a password on a sign-up page, and turn the offer to save off.
---

The browser extension can save a login to your phone. You need a [paired browser](/docs/start/pair-a-browser). Nothing is sent until you choose **Save**, and nothing is saved until you approve it on the phone.

## Save a login you typed

1. Sign in, sign up or change a password as usual. A card appears on the page: **Save to Zarkey?**
2. Click **Save**. The card shows **Confirm on** and the name of your phone, and counts down 60 seconds.
3. The phone shows a **Browser request** notification. Open it.
4. For a new login, check the **Username**, the password and where it is **Saved as**, then tap **Save**. This needs no unlock.
5. For a login you already have, the phone asks **Update the password?** Tap **Update** and confirm with your fingerprint or passphrase. Only the password changes; notes, one-time codes and other fields stay.

When the phone cannot tell which login you mean, for example when the site has one named `login` or `work`, it asks **Update which login?** Tap one, or **Save as new**. If the login you pick has another username, the phone shows both and asks again before anything changes.

With several phones paired, choose the phone on the card before you click **Save**. The choice is for that login only.

After saving, tap **Edit** on the phone to add a note or change the entry.

If nobody answers in time, the card shows **No answer** with **Try again**. If you do not use the card, the login is dropped from the browser after 2 minutes.

## Generate a password

1. On a sign-up or change-password page, click the new password box, then **Generate password**.
2. Click **Use password**. The password is filled into the page.
3. Submit the page. The card offers to save it.

To choose **Characters** or **Words** and other options, click the Zarkey button in the toolbar, then **Generate password**. The list in the box uses the options you chose last.

Until it is saved, the password is listed under **Not saved yet** in the popup, with **Save**, **Copy** and **Discard**.

:::caution[Save it before you close the browser]
An unsaved password is kept in memory only. It is gone when the browser closes, and you then have to reset the password on that site.
:::

## Turn the offer off

- **For one site:** click **Never for this site** on the card. The sites are listed under **Never save on** in the popup settings, where you can remove them.
- **For every site:** in the popup settings, turn off **Offer to save logins**.

**Generate password** and **Fill from phone** work with the offer off.

## When no card appears

- The tab was open before the extension was installed or updated. Reload the page.
- Zarkey filled the password itself, so it is already on the phone.
- The form is a payment form, or its only password field is a PIN or a card security code. These are never offered.
- The site is on the **Never save on** list, or the offer is off.
- The browser does not give Zarkey access to the site. Check the extension's site access in the browser's extension settings.
- The sign-in box belongs to another site and is embedded in the page, or the page is `http`. These are not supported.
