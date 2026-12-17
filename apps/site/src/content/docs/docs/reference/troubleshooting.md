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

The address answers, but what answers is not a Zarkey relay. Check that the address points at your relay and not at another service. To run your own, see [Run the relay](/docs/self-host/run-the-relay/).

## Update Zarkey, or Relay needs an update

The app, the extension and the relay each speak a protocol version, and the versions of the two sides do not overlap. Update the side the message names.

## No sign-in request on the phone

Check three things on the phone:

- Notifications are allowed for Zarkey.
- Battery optimisation is off for Zarkey.
- The phone is online.
