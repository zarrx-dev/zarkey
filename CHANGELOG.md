# Changelog

## Unreleased

### Added

- **extension**: A Zarkey icon in login boxes. Click the box to fill a login or a code from your phone, or to make a new password, without opening the popup. With several phones paired, it lists each one.
- **extension**: "Hide on this site" in that list, and "Show in login boxes" and "Hidden on" in the settings.
- **extension**: Boxes such as "Password or OTP" offer both the login and the code.

### Changed

- **site**: The privacy policy, the security model and the guides describe the icon and list in login boxes.
- **site**: The troubleshooting page says what to do when a key has been revoked.

### Fixed

- **extension**: On a page with a newsletter box above the sign-in box, the username goes into the box you are using.
- **extension**: On a page with two login forms, the one you are using is filled.
- **extension**: Code pages are found when the site lays one invisible box over drawn digits, as Infisical does, or numbers its boxes, as PayPal does.
- **extension**: Card security codes, PIN digits and security answers are no longer taken for a one-time code or a password.
- **extension**: A box that asks for an email or mobile number to send a code to is treated as a login box.
- **extension**: The email is saved too when a site, such as Google, shows only the password box.
- **extension**: The username is filled on a page where it sits beside masked PIN digits, a security answer or a card number.
- **extension**: A security answer is no longer offered for saving as a password or a username.
- **core**: Entries are no longer encrypted to a GPG key that has been revoked. Saving says whose key it is, or uses the new key when one with the same email is there.
- **mobile**: Removing the store now also forgets which entries were used in which apps and on which sites, the passwords generated for it and the downloaded site icons.
- **extension**: Saving a login, and save cards in other tabs, no longer wait for a tab that is frozen or showing an alert.
- **mobile**: "Generate password" on a change-password page no longer overwrites your current password, and saving there keeps the new one.
- **mobile**: A card's hidden security code is no longer taken for a password, or the box before it for a username.
- **mobile**: A hidden security answer or single PIN digit is no longer taken for a password or a sign-up.
- **extension**: A box that only says "One-time password" or "One-time PIN" is found as a code box.
- **extension**: More hidden card codes are left alone, and a new-password box whose hint mentions your current password still gets the new password.
- **extension**: On a sign-in that also asks for a memorable word, the username and password are filled and saved, and the memorable word is left alone.
- **mobile**: On a sign-in that also asks for a memorable word, the password is no longer put into the memorable word box.

## 0.3.1 - 2026-12-31

### Changed

- **mobile**: One-time codes are no longer copied after a login is filled. Turn on "Copy one-time code after filling" in Settings, Autofill to have them copied.
- **mobile**: The "Remember with fingerprint?" question is gone. A tick box where the passphrase is typed replaces it.

### Fixed

- **mobile**: When a password made while signing up cannot be saved, for example because a GPG key has expired, Zarkey now opens the entry form with it instead of closing without a message.
- **mobile**: A one-time code is never copied when only the username or email was filled.
- **mobile**: After a login is filled, the one-time code is also offered on pages with one box per digit and on plain code boxes.
- **mobile**: The one-time code is still offered at the next step when the phone closed Zarkey in the background after the password was filled.
- **mobile**: On sign-ins with a security check between the email and the password, as on AWS, the password box gets its suggestion.
- **mobile**: Phones without a fingerprint now see "screen lock" where that is what they use, and the option is hidden where neither can be used.
- **mobile**: On pages that contain parts of other sites, autofill now matches each part to its own site.
- **mobile**: Boxes that ask for a password or a code, such as "Password or OTP", get the login suggestion, and the code too when the login has one. A box that asks for an email or mobile number to send a code to is a login box.
- **mobile**: Zarkey no longer offers to save the hotspot or Wi-Fi password typed in the phone's settings.

## 0.3.0 - 2026-12-30

### Changed

- **site**: The privacy policy and the security model describe what the extension reads, sends and keeps when it offers to save a login.
- **mobile**: QR codes are read by an open-source library instead of Google's.
- **core**, **mobile**, **extension**, **relay**: Updated libraries, with security fixes in the JSON, git and encryption ones.
- **core**, **mobile**: Updated the OpenPGP library, with a security fix for RSA keys. More kinds of GPG keys work, and a few malformed or very old ones are now refused.
- **mobile**: Google's Install Referrer library and its permission are no longer in the app.
- **mobile**: Search is now behind an icon.
- **mobile**: Moving a login keeps its site folder.
- **mobile**: Inside a site's folder the login name is on top.
- **mobile**: The "New entry" button is now "New".
- **site**: The privacy policy says the app keeps the names of your last five opened entries, and how to turn that off.
- **mobile**: Settings is grouped into Vault, Passwords and App. Theme, Vault list, Icons and Recently used moved to a new Appearance page.
- **mobile**: On a save request from a paired browser, you can see the password before saving or updating.
- **mobile**: The vault has a smaller title with a logo that shows whether it is locked or unlocked. Tap it to lock.

### Added

- **site**: A guide to organizing the vault, steps for a key that has expired, and new pictures of the app.
- **mobile**: A notification shows while Zarkey is unlocked. Tap it to lock.
- **mobile**: Zarkey locks when the phone locks, unless a new entry or edit form is open.
- **mobile**: A card on the vault offers autofill when it is off, or when a browser does not use it, and Autofill settings lists your browsers.
- **mobile**: When Google Play has a newer version, Zarkey offers the update in its own dialog.
- **mobile**: "Encrypt usernames" in Security, off by default. New entries then keep the username, network name, customer ID or server user inside the encrypted entry, under a plain name such as "login".
- **mobile**: An "Encrypt usernames" switch when importing a password file. New logins are then named after the site and their title in the file, with the username inside the entry.
- **mobile**: With "Encrypt usernames" on, new entries from authenticator codes keep the account inside the entry.
- **site**: Docs page "Save logins from the browser". The pairing guide describes the new steps.
- **mobile**: Move logins and folders as in a file manager, and make new folders.
- **mobile**: Rename a folder.
- **mobile**: Undo after a move or a rename.
- **mobile**: Search finds folders too, and takes several words in any order.
- **mobile**: Folders show their path, and each part of it opens that folder.
- **mobile**: An empty search shows recently used entries, with a switch in Settings.
- **mobile**: "Open-source licences" lists everything the app holds, each with its full licence text.
- **mobile**: About links to the website, the privacy policy and the source code.
- **extension**: Every package carries the licences of the third-party software in it.
- **relay**: The build and the Docker image carry the licences of the third-party software in them.
- The licence has an additional permission for Google's libraries in the Android app.

### Fixed

- **mobile**: A login named "login" without a username no longer shows "login" as its username in the edit form.
- **extension**: A login without a username no longer clears the username already typed on the page.
- **mobile**: Zarkey now locks by itself while it is in the background, not only when you return to it. Android may run this a few minutes late.
- **mobile**: Moving, renaming a folder, Undo and changing the path of a login in its form are refused when they would change which keys can open a login.
- **mobile**: On a request from a paired browser, the keyboard no longer covers the vault search and its results, or the sign-up and save forms.
- **mobile**: When you choose a login or code to send to a paired browser, the site's address now stays on screen, also while you search.
- **mobile**: A Wi-Fi entry named after its network stays a Wi-Fi entry when you move it out of the wifi folder.
- **core**, **mobile**: Logins are no longer saved to a GPG key that has expired. Saving, adding or removing a device then stops and names the key; entries you already have still open.

## 0.2.0 - 2026-12-25

### Changed

- **extension**: Zarkey now asks for access to websites, which the offer to save logins needs. Chrome turns the extension off after the update until you accept it.
- **extension**: "Generate password" replaces "Create login with phone" on sign-up pages, and also works on change-password pages. The password is made in the browser and filled into the page, then saved to the phone.
- **extension**: After you tap the right number on the phone, the popup shows a picture and "Choose the login on your phone" instead of the number.
- **mobile**: The notification for a request from a paired browser now says "Browser request".
- **extension**: The popup shows the phone at the top right on every screen, with an arrow to switch when several are paired. Settings moved there too, and the bar at the bottom is gone.

### Fixed

- **extension**: A pairing or a request that took longer than 30 seconds could be lost: the phone said "Paired" or "Sent" while the browser showed nothing. The browser now keeps waiting until the request ends.
- **extension**: A relay that does not respond no longer blocks the extension. Sending gives up after 10 seconds.
- **mobile**: A new request from the browser now replaces the finished screen of the one before it.
- **relay**: Update `ws` to 8.23.4, which fixes a memory exhaustion advisory (GHSA-37g9-w4hg-h9qr). If you host your own relay, update it.
- **mobile**: "Add a remote" in Settings no longer replaces the store on the phone. A repository that already holds another store, other files or different changes is refused and nothing is changed; when the phone's store is empty, the app offers to use the store from the remote.
- **core**: Sync and setup now work with a repository that has no commits yet, so a new remote no longer leaves sync failing and new entries impossible to save.
- **mobile**: Setup no longer replaces the phone's key without asking.
- **core**: A store on a branch other than the repository's default one is now found; when several branches could hold it, the app asks for the branch name.
- **mobile**: "Remove store" now also deletes the trusted keys and the git credentials. The phone's own keys stay.
- **mobile**: The app now also locks when it is left open without a touch for the "Stays unlocked" time (one minute when it is set to "Not at all"), and an open entry or edit screen closes back to the list instead of staying on screen.
- **mobile**: A fresh install no longer creates a push token on its own. The token is now only created after a browser is paired and notifications are allowed.
- **core**: Cloning an empty store now starts on the `main` branch instead of one named by the device's git settings, so the first push lands on the remote's branch.
- **mobile**: A long generated password or passphrase now wraps over several lines instead of being cut off.
- **mobile**: The number prompt for a sign-in request names the paired browser instead of always saying Brave.
- **mobile**: Removed the "Sign-in request timeout" setting, which was saved but never used. Settings saved with it still load.

### Added

- **extension**: Offer to save logins. After you sign in, sign up or change a password, a card on the page offers to save the login to the phone. It is on by default; turn it off in the popup settings, or for one site with "Never for this site". With several phones paired, choose the phone on the card.
- **extension**: Password generator with characters or words, and a "Not saved yet" list for generated passwords that are not on the phone yet.
- **mobile**: Save a login from the browser. A new login is saved with one tap; for one you already have, only the password is replaced, and notes, one-time codes and other fields stay. "Edit" on the Saved screen opens the entry.
- **relay**: `POST /v1/progress` passes one encrypted message from the phone to the waiting browser while a request is still open. It is not stored.
- **site**: Cookie-free visit counts with our own self-hosted analytics, served through the site's own domain, plus a count of clicks on the Google Play and Chrome Web Store badges. The privacy policy describes what the website records; the app, the extension and the relay still collect nothing.
- **site**: The Get started, Pair a browser, Autofill on Android and Import from another app guides now show the app's screens.
- **mobile**: Import from another app, in Settings and on an empty vault. A password file (CSV) from Chrome or Google Password Manager, Bitwarden, 1Password, LastPass, Apple Passwords, Firefox or Proton Pass is recognised from its header row and kept whole: password, username, URL, notes, one-time codes and extra fields. One-time codes come from a Google Authenticator export QR, an Aegis JSON or a 2FAS file; each code goes onto the matching login or a codes-only entry. Password-protected exports (Proton Pass, Aegis with encryption on, 2FAS with a password) open with their file password, which is used once in memory and never stored; Proton Pass zip exports keep every website and custom field. Entries already in the store are compared: identical ones are skipped, new fields are merged, and differences are listed to keep the current or use the imported version. Everything is encrypted on the phone and saved as one change, and the Done screen offers to delete the export file.
- **core**: Import readers for the password CSVs and authenticator exports above, with duplicate matching, merging and one-commit apply, plus decryption of password-protected Proton Pass (OpenPGP), Aegis (scrypt, AES-GCM) and 2FAS (PBKDF2, AES-GCM) exports and the Proton Pass JSON export.
- **site**: Docs page "Import from another app" with export steps and official links for each supported app, a line on the home page and an import question on the home and Support pages.
- **site**: New home page copy with a comparison, store choices and links to the code and security model.
- **site**: Link to the Chrome extension on the Chrome Web Store from the home page, the Get started guide and the README.
- **mobile**: `ZARKEY_APP_ID`, `ZARKEY_EXPO_OWNER` and `ZARKEY_EAS_PROJECT_ID` set the app ID and Expo project at build time, so a self-built app needs no edits to tracked files. With `ZARKEY_APP_ID` set, the official Expo project is never used, and autofill skips the app's own screens under the custom ID too.
- **site**: Guide "Build your own app": Firebase, Expo push credentials, build, signing and what stops working without push.
- **site**: Link to the Android beta on Google Play from the home page and the Get started guide.
- **mobile**: Android app that reads a `pass`-compatible, GPG-encrypted git store, syncs it with git, decrypts entries only when needed and provides Android autofill.
- **extension**: Browser extension that pairs with the phone by QR code and fills a login after the phone approves it.
- **relay**: Relay server that forwards encrypted messages between the extension and the phone. It is published as a Docker image on GHCR (`ghcr.io/zarrx-dev/zarkey-relay`) for linux/amd64 and linux/arm64.
- **deploy**: Self-hosting guide and an example compose file for the relay.
- **extension**: Choose the relay in the popup before pairing. The address is checked against the relay's `GET /v1/info` before it is saved.
- **relay**: `GET /v1/info` reports the service, the supported protocol range (oldest and newest) and relay version.
- **site**: Website at zarkey.zarrx.com in `apps/site` (Astro with Starlight, fully static): home page with the number match and how-it-works animation, a simulated sign-in to try, searchable docs, support, privacy policy and terms, share images, sitemap, `llms.txt`, favicons and Cloudflare Pages headers.
- **tooling**: Contributing guide, Contributor License Agreement with a signing bot, code of conduct, issue forms and a pull request template.
- **tooling**: `scripts/build-android.sh --aab` builds the release app bundle instead of the APK.
