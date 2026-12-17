---
title: Build your own app
description: Build the Zarkey Android app under your own app ID, with your own Firebase and Expo push set-up.
---

## Do you need this?

Most people do not. The app on Google Play already works with your own relay, notifications included, and needs no Firebase set-up. The phone learns the relay's address from the QR code when you pair. It registers its Expo push token with that relay, and the relay sends each sign-in request to the Expo push service with that token. See [Run the relay](/docs/self-host/run-the-relay).

You need the steps below only if you build the app yourself and want notifications in your build.

## What you need

- The source code, and everything the Android build needs. See [Building from source](https://github.com/zarrx-dev/zarkey#building-from-source) in the README.
- A Google account for Firebase.
- A free Expo account.
- A relay you can reach over https. See [Run the relay](/docs/self-host/run-the-relay).

## Set it up

1. **Pick an app ID.** An Android package name such as `com.example.zarkey`. It needs at least two parts separated by dots. Each part starts with a letter and holds only letters, digits and underscores. The development variant (`APP_VARIANT=development`) adds `.dev` to it.
2. **Create a Firebase project** in the [Firebase console](https://console.firebase.google.com). Add an Android app with exactly your app ID, plus a second one with the `.dev` ID if you build the development variant. Download `google-services.json` and put it in `apps/mobile/`. The file is gitignored, and the build stops without it.
3. **Create an Expo project** on [expo.dev](https://expo.dev) with the slug `zarkey`. Copy its project ID.
4. **Set the three variables.** Keep using this terminal for the next steps.

   ```sh
   export ZARKEY_APP_ID=com.example.zarkey
   export ZARKEY_EXPO_OWNER=your-expo-account
   export ZARKEY_EAS_PROJECT_ID=your-expo-project-id
   ```

5. **Give Expo the Firebase key.** In the Firebase console, open **Project settings**, **Service accounts**, and click **Generate new private key**. Then run this in `apps/mobile/`:

   ```sh
   npx eas-cli credentials
   ```

   Choose **Android**, a build profile, **Google Service Account**, **Manage your Google Service Account Key for Push Notifications (FCM V1)**, then **Set up a Google Service Account Key** and **Upload a new service account key**. You can also upload it on expo.dev under **Project settings**, **Credentials**. Expo's own steps are in [Add Android FCM V1 credentials](https://docs.expo.dev/push-notifications/fcm-credentials/).

   :::caution
   The service account key is a secret. Anyone who holds it can send notifications as your app. Do not commit it, and do not put it on the relay. The relay never needs it. Only Expo does.
   :::

6. **Build.** From the repository root:

   ```sh
   pnpm install --frozen-lockfile
   pnpm native:build
   cd apps/mobile
   pnpm exec expo prebuild --platform android --clean
   cd android && ./gradlew assembleRelease
   ```

   The APK is at `apps/mobile/android/app/build/outputs/apk/release/app-release.apk`. Use `./gradlew bundleRelease` for an app bundle.

| Variable | Meaning |
| --- | --- |
| `ZARKEY_APP_ID` | Android package name and iOS bundle ID. |
| `ZARKEY_EXPO_OWNER` | Your Expo account or organization. |
| `ZARKEY_EAS_PROJECT_ID` | Your Expo project ID. |

With `ZARKEY_APP_ID` set, the build never uses the Zarkey project's Expo account or project ID. If you leave the other two unset, the app has no project ID and cannot get a push token. See the section below. A wrong app ID stops the build with an error that says what is wrong.

## Signing

`assembleRelease` and `bundleRelease` sign with the debug key that Expo's generated Android project contains. That key is public, so the result is good for your own phone and for testing, nothing more. For a build you keep or distribute, sign the APK or bundle with your own key, for example with `apksigner`. A phone only updates an app that is signed with the same key, so keep that key safe. Google Play wants its own signing set-up, described in the Play Console help.

## Pair and test

1. Install the APK and open the app.
2. Pair a browser, using your relay. Allow notifications when the phone asks.
3. Open a login page in that browser and ask for a sign-in. The phone shows a notification.

## Without push set up

What breaks depends on what is missing:

- **No project ID (you left `ZARKEY_EAS_PROJECT_ID` unset), or no Google services on the phone:** the app cannot get a push token. It never registers the pairing with the relay, so the relay does not know it. The extension's sign-in requests fail with "This pairing was removed. Pair again." Pairing still looks successful on the phone. The app tries again at each start.
- **A token, but no FCM key uploaded to your Expo project:** the pairing works, but Expo cannot deliver the push. The relay logs `push failed` or nothing at all, no notification arrives, and the request ends after about a minute. The phone never learns the request exists, so you cannot answer it by opening the app.
- **Notifications turned off on the phone:** the app does not ask for a token, so you get the first case.

Autofill on the phone, unlocking, reading and syncing the store do not use push and keep working.

## Relay access token

`EXPO_ACCESS_TOKEN` on the relay is needed only if you turned on **Enhanced push security** for your own Expo project. Create an access token in your Expo account settings, set it on the relay, and the relay sends it with every push. With enhanced security on and no token, Expo rejects the pushes. Without enhanced security, leave it empty. See the relay [settings](/docs/self-host/run-the-relay#settings).
