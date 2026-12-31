---
title: Security model
description: What the browser, the relay, the phone, the push services and your git host can see, how a request is protected, and what Zarkey does not protect against.
---

Your logins stay encrypted in a store you own. A login leaves the phone only when you approve a request, and it goes to the browser that asked, encrypted so that only that browser can open it.

## Who sees what

| Party | Can see | Cannot see |
| --- | --- | --- |
| Browser extension | The site address of the tab you use it on. The answer to a request: the username and password, or the code, for that site. A password for a two-step login stays in memory for up to 2 minutes. While **Offer to save logins** is on, the username and password you submit on a page, kept in memory for up to 2 minutes or until the request to save them ends. A generated password, kept in memory until you save or discard it or close the browser. Its pairing keys, kept in the extension's storage. | Your store, your key, your passphrase, other entries. |
| Relay | Encrypted messages, random ids, your phone's push token, timestamps, the end time of a pairing and how often a pairing sends requests. | Site addresses, usernames, passwords, codes, device names and browser names. It cannot read or change a message. It can drop or delay one. |
| Phone | Everything in your store, once you unlock. The site address and request type the browser sends, the username and password of a login you choose to save, and the browser and extension version. | Anything else on the page. |
| Push services (Expo, Google Firebase Cloud Messaging) | A device token, the app id, random request ids, the time and the kind of message. | The site, the username, anything secret. Older app versions send the fixed text "Sign-in request" and "Open Zarkey to review it". |
| Git host | Encrypted entries, entry names and folder paths in plain text, public keys, with the name and email you gave them, commit author and time, your IP address. | What is inside an entry. |
| Sites you have logins for | Your phone's IP address when the app fetches their icon. Turn this off in **Settings**, **Appearance**, **Icons**, **Download site icons**. | Anything else. |

The hosted relay and this website sit behind Cloudflare, which sees IP addresses and encrypted relay traffic. A relay you run is run by you. The relay's own logs hold no IP addresses, but a proxy in front of it might.

## How a request is protected

Zarkey uses X25519 key agreement, HKDF with SHA-256, and XChaCha20-Poly1305 encryption.

**Pairing**

1. The extension makes a key pair, a random secret and a channel id. The QR code carries the relay address, the channel id, the extension's public key and the secret.
2. The first messages are sealed with a key made from the secret and the channel id. The relay never sees the QR code, so it cannot open them.
3. The phone makes its own key pair. Both sides derive the pairing key from the shared X25519 secret, the secret from the QR code and both public keys.
4. Both screens show a six-character code derived from the secret. You check that they match.
5. Each call to the relay carries a random token. The relay keeps only its SHA-256 hash. A second token, used only by the phone, is the only way to change when the pairing ends.

**Each request**

1. The extension seals the request with the pairing key. The request holds the site address, the request type, the time, and the browser and extension version. A request to save a login also holds its username and password. Associated data ties the message to the pairing and the request id.
2. The relay checks the token, keeps the sealed request for 60 seconds and sends a push notification.
3. The phone opens the request. It refuses one whose time is more than 60 seconds from its own clock.
4. Both sides derive a two-digit number from the pairing key and the request id. The browser shows it. The phone shows three numbers and you tap the one you see. The relay does not have the pairing key, so it cannot know the number. A wrong number denies the request.
5. You pick an entry. The phone asks for your fingerprint or passphrase, decrypts only that entry and seals the answer with the pairing key, tied to the same request id.
6. The extension opens the answer and fills the page, but only if the tab is still on the same site address.

**A request to save a login**

It is sealed the same way and sent only after you click **Save**. It has no number to match, because no login leaves the phone. The phone writes nothing until you tap **Save** or **Update**. Changing a login you already have also needs your fingerprint or passphrase.

The card on the page never contains the password, and it reacts only to real clicks, not to clicks made by the page's scripts.

**The icon and list in login boxes**

The list opens only when you click or tab into a box, and opening it sends nothing. It shows the names of your paired phones, never your usernames or passwords. The page's scripts cannot read the list. It ignores clicks made by scripts, and clicks while it is covered, see-through or has just moved. Firefox cannot tell the list when a page covers it with something that lets clicks through, so such a click counts there. It can send a request to your phone, but no saved login is filled until you approve it. A password you generate there is shown in the list until you use it or close the list.

Extension version 0.1.0 cannot save a login this way. Its request to create a login holds the username typed on the sign-up page, and the phone makes the password.

**At the relay**

- A request id is remembered for 10 minutes, so a request cannot be replayed.
- A pairing can send 30 requests an hour.
- A pairing ends at the time you set. The relay then deletes it.
- Pairing messages, requests, answers and replay ids are deleted within minutes. The [privacy policy](/privacy) lists each period.

## What Zarkey does not protect against

- **A compromised browser.** A page, another extension or malware in the browser can read a login after it is filled. The phone shows the site address the browser reports, and a compromised browser can report a wrong one.
- **A compromised phone.** Or someone who holds your unlocked phone and can pass the fingerprint prompt. The prompt also accepts your phone's screen lock.
- **A look-alike site.** Check the site address on the phone before you approve. Zarkey lists the logins for the site shown, and **Search** lets you send any entry.
- **A paired browser.** It can send requests until its pairing ends. You approve each one.
- **Entry names.** As with `pass`, your git host and anyone with access to the repository can see entry names. [Encrypt usernames](/docs/start/organize#encrypt-usernames) keeps the username out of the names of new entries. The site's name stays readable.
- **Metadata.** The relay and the push services can tell when requests happen.
- **A weak passphrase.** The key is encrypted with its passphrase. A key imported without one is not.
- **Lost keys.** Zarkey cannot recover your key, your passphrase or your store.
- **The relay being down.** Browsers cannot fill until it is back. Autofill on the phone does not use the relay.
