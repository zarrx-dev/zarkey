---

title: Privacy policy
description: What Zarkey stores, what the relay sees, which third parties are involved and what rights you have. No account, no ads, no tracking in the app.
updated: 2026-12-31
---

This policy covers Zarkey: the Android app, the browser extension, the relay software and the hosted relay, and this website. It describes what the software does on the date above.

## Who we are

Zarkey is made and run by Zarrx Technologies, India (“we”, “us”). We operate the hosted relay and this website. You can reach us at [zarkey@zarrx.com](mailto:zarkey@zarrx.com).

Zarkey has no accounts. If you email us, we use your address only to reply.

## The short version

- No account, no ads. The app, the extension and the relay collect no analytics and do no tracking.
- This website counts visits with our own cookie-free analytics. See [This website](#this-website).
- Your secrets stay encrypted in a store you own. A login reaches your browser only after you approve it on your phone.
- The relay sees only encrypted messages and random ids.
- Some parties see technical data. See [Third parties](#third-parties).

## The Android app

### On your phone

The app keeps its data in its private storage: your phone key, a copy of your store, settings, paired browsers, site icons, your git credentials and the names of your last five opened entries (not encrypted). Turning off "Recently used" in Settings deletes those names and stops keeping them. The phone key is protected by its passphrase. If you turn on fingerprint unlock, the Android Keystore keeps the passphrase behind your fingerprint or screen lock. After a login is filled, the app remembers the app or site and the name of that entry for five minutes, so it can offer the one-time code on the next step. It never keeps the password or the code there. An expired record is deleted the next time autofill starts. We never receive any of it.

:::caution[No backup by us]
Android backup is off for Zarkey. Your git repository and your key backup are the only copies.
:::

### Permissions

- **Camera:** only to scan QR codes: pairing a browser, adding a device, and one-time codes.
- **Notifications:** to show requests from your paired browsers, and that Zarkey is unlocked.
- **Biometrics:** to approve a sign-in and unlock your key with your fingerprint.
- **Autofill:** to fill logins in apps and sites on your phone. It works offline.
- **Installed apps:** to show app names and icons next to their logins.

### Site icons

For each site you save a login for, the app fetches the icon directly from that site, so the site sees your IP address. You can turn this off in Settings.

### Git sync

The app syncs your store with the git host you choose. Entry contents stay encrypted.

:::caution[Entry names are not encrypted]
As with `pass`, your git host and anyone with access to the repository can see entry names such as `github.com/work`.
:::

## The browser extension

Each request goes to your phone encrypted, and only your phone can open it. It holds the site address, the request type, and the browser and extension version. A request to save a login also holds its username and password.

:::note[Extension version 0.1.0]
Version 0.1.0 has no offer to save logins, no password generator and no access to websites. It runs only on the tab you are on, when you use it. When you create a login with your phone, the request also holds the username you typed on the sign-up page.
:::

### Offer to save logins

When you sign in, sign up or change a password, the extension can offer to save that login to your phone. To do this it looks for sign-in and password forms on the pages you open, using the names, labels and buttons of the form. When you submit one, it reads the username and password. It is made to skip payment forms, card security codes and PINs. It does not collect other page content and keeps no list of the pages you visit.

Nothing is sent until you choose **Save**, and nothing is saved until you approve it on your phone. We never receive the login in a form we can read.

This is on by default. You can turn it off in the extension's settings, or for one site with **Never for this site**. While it is off, or no phone is paired, the extension does not offer to save.

### The icon in login boxes

When you use a username, password or code box, the extension can show its icon there, with a list to fill from your phone or make a new password. To know which box it is, it looks at the names, labels and buttons of the forms on the page. It does not read what you type for this. Nothing is sent until you choose a phone in the list.

This is on by default. You can turn it off in the extension's settings, or for one site with **Hide on this site**. No icon shows while no phone is paired.

### What it keeps

- **In the browser's storage:** your pairings, the relay address, your settings, the sites you chose never to save on and the sites you hid the icon on.
- **In memory only, never on disk:**
  - a username or login you submitted, for up to 2 minutes, and longer only while a request to save it is open or can be tried again;
  - the password for a two-step login, for up to 2 minutes;
  - a password you generated, until you save it, discard it or close the browser;
  - a salted hash of the last passwords and codes Zarkey filled in a tab, until the tab closes, so it does not offer to save them again.

A generated password that you have not saved is lost when the browser closes. We cannot recover it.

### Permissions

- **Access to websites:** to show the icon in login boxes, and to notice a submitted login and offer to save it. It covers `https` pages and pages on your own computer (`localhost`).
- **`activeTab` and `scripting`:** to find the login fields and fill them when you use the extension.
- **`storage`:** to keep what is listed above.
- **`alarms`:** to end a pairing, and drop an unsaved login, on time.

The extension gets updates from the Chrome Web Store.

## The relay

The relay passes encrypted messages between your browser and your phone. It has no accounts and sets no cookies. It stores the following:

| What                | Contents                                                                                | Kept for                                                |
| ------------------- | --------------------------------------------------------------------------------------- | ------------------------------------------------------- |
| Pairing records     | A pairing id, your phone’s push token, token hashes, timestamps, flags and the end time | Until you unpair or the pairing ends                    |
| Requests            | A request id and the encrypted request and answer                                       | 60 seconds; an answer nobody collected, 30 seconds more |
| Pairing channels    | A channel id and the encrypted pairing messages                                         | 5 minutes, or until collected                           |
| Used request ids    | Random ids, kept to stop a request being replayed                                       | 10 minutes                                              |
| Rate-limit counters | A count of requests per pairing (30 per hour)                                           | 1 hour                                                  |

It cannot read sites, usernames, passwords or device names. Its logs hold no IP addresses. The hosted relay runs behind Cloudflare.

:::note[Your own relay]
A relay you set in the extension is run by whoever runs it. This policy does not cover it.
:::

## Push notifications

Alerts about browser requests go through Expo and Google Firebase Cloud Messaging. They see a device token, random ids and the time, never the site or username.

## This website

The website is made of static pages. It sets no cookies.

We use our own cookie-free analytics, hosted on our own server. It records which pages are visited, the site you came from, your country and your device type. It does not record your name or contact details. We do not share or sell this data.

Cloudflare delivers and protects the website. It may process standard request data, such as your IP address, to do that.

## Third parties

| Party                      | Why                                                | What they see                                                                                             |
| -------------------------- | -------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| Expo                       | Delivers push notifications                        | Push token, app id, random request ids, timing                                                            |
| Google (FCM)               | Delivers push notifications on Android             | Device token, app id, random request ids, timing                                                          |
| Google Play, Chrome Web Store | Install and update the app and the extension    | What Google collects under its own policies                                                               |
| Cloudflare                 | Sits in front of the hosted relay and this website | IP addresses, standard request data and encrypted relay traffic                                           |
| Your git host              | Stores and syncs your store                        | Encrypted entries, plain-text entry names and paths, public keys, with the name and email you gave them, commit author and time, your IP address |
| Sites you store logins for | Site icons are fetched from them                   | Your phone’s IP address                                                                                   |

## Your rights

Under India’s Digital Personal Data Protection Act, 2023, you can ask what data we hold about you, have it corrected or erased, and complain.

We hold almost nothing that identifies you. To delete it, unpair your browsers in the app and uninstall it. Data held by the third parties above follows their own policies.

If we cannot resolve a complaint, you may approach the Data Protection Board of India.

## Children

Zarkey is not meant for children under 13. If you are under 18, use it only with your parent or guardian’s permission.

## Changes to this policy

We may update this policy and will change the date at the top. Using Zarkey after a change means you accept it.

## Grievance officer and contact

- **Name:** Shahzar
- **Email:** [zarkey@zarrx.com](mailto:zarkey@zarrx.com)
- **Business:** Zarrx Technologies, Kanpur, Uttar Pradesh, India
- **Reply:** Within 30 days
