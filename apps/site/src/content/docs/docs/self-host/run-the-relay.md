---
title: Run the relay
description: Run your own Zarkey relay with Docker Compose, put HTTPS in front of it and use it in the extension.
---

The relay forwards encrypted messages between the browser and the phone. Running your own is optional. The extension uses the hosted relay unless you set another.

## The image

The image is published on GitHub Container Registry for linux/amd64 and linux/arm64:

```text
ghcr.io/zarrx-dev/zarkey-relay:0.1.0-rc.1
```

To build it yourself instead, run this from the root of the source repository:

```sh
docker build -f apps/relay/Dockerfile -t zarkey-relay .
```

Then use `zarkey-relay` as the image name below.

## Compose file

```yaml title="compose.yml"
# Put a reverse proxy with HTTPS in front of port 8787.
# EXPO_ACCESS_TOKEN is optional: set it only if your Expo push account requires a token.
services:
  relay:
    image: ghcr.io/zarrx-dev/zarkey-relay:0.1.0-rc.1
    restart: unless-stopped
    environment:
      PORT: "8787"
      DB_PATH: /data/relay.db
      LOG_LEVEL: info
      EXPO_ACCESS_TOKEN: ${EXPO_ACCESS_TOKEN:-}
    volumes:
      - relay-data:/data
    ports:
      - "8787:8787"

volumes:
  relay-data:
```

Start it and check it:

```sh
docker compose up -d
curl http://localhost:8787/health
```

The relay keeps its data in one SQLite file. Keep the file on a volume. It holds the pairings. If you lose it, pair your browsers again.

## Settings

| Variable | Default | Meaning |
| --- | --- | --- |
| `PORT` | `8787` | Port the server listens on. |
| `DB_PATH` | `/data/relay.db` in the image | SQLite file. Keep it on a volume. |
| `LOG_LEVEL` | `info` | `debug`, `info`, `warn`, `error` or `silent`. |
| `EXPO_ACCESS_TOKEN` | empty | Optional token for Expo push notifications. |

The relay sends push notifications through the Expo push service, so it needs outbound access to it. The app from Google Play needs nothing else for notifications. If you build your own app, see [Build your own app](/docs/self-host/build-your-own-app).

## HTTPS proxy

The extension accepts only `https://` addresses, except `localhost` and `127.0.0.1`. Put a reverse proxy with HTTPS in front of port 8787. The proxy must pass WebSocket connections, which the relay uses on the paths that end in `/wait`.

An example for Caddy, which gets a certificate by itself:

```text title="Caddyfile"
relay.example.com {
    reverse_proxy localhost:8787
}
```

The relay does not log IP addresses. Your proxy might.

## Check it

Open `/v1/info` on your address, with your own domain:

```sh
curl https://relay.example.com/v1/info
```

A Zarkey relay answers with JSON like this:

```json
{"service":"zarkey-relay","protocol":1,"minProtocol":1,"version":"0.1.0"}
```

## Use it in the extension

Set the relay before you pair.

1. Open the extension popup. Do not pair yet.
2. Click the relay line under **Pair with your phone**.
3. Enter the **Relay address** and click **Save**. The extension checks `/v1/info` first.
4. Pair as usual. See [Pair a browser](/docs/start/pair-a-browser).

**Reset** goes back to the default relay.

The pairing uses the relay it was made on, and the phone learns the address from the QR code. To change the relay later, unpair every phone, set the new address and pair again.

If the extension refuses the address, see [Troubleshooting](/docs/reference/troubleshooting).
