import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { serve } from "@hono/node-server";
import { WebSocket, WebSocketServer } from "ws";
import { ExpoPushSender } from "../core/expo-push.ts";
import { Relay } from "../core/relay.ts";
import type { Logger, PushSender, WaitSink } from "../core/types.ts";
import { createApp } from "./app.ts";
import type { Config } from "./config.ts";
import { createLogger } from "./logger.ts";
import { SqliteStore } from "./sqlite-store.ts";

const SWEEP_INTERVAL_MS = 30_000;

export interface StartOptions {
  config: Config;
  push?: PushSender;
  logger?: Logger;
  now?: () => number;
}

export interface RunningRelay {
  port: number;
  relay: Relay;
  close(): Promise<void>;
}

const PAIR_WAIT = /^\/v1\/pair\/([^/]+)\/wait$/;
const REQUEST_WAIT = /^\/v1\/requests\/([^/]+)\/wait$/;

/** Starts the self-hosted relay: SQLite store, Hono routes and WebSocket waits. */
export async function startRelay(options: StartOptions): Promise<RunningRelay> {
  const { config } = options;
  const logger = options.logger ?? createLogger(config.logLevel);
  const store = new SqliteStore(config.dbPath);
  const push =
    options.push ?? new ExpoPushSender({ accessToken: config.expoAccessToken });
  const relay = new Relay({
    store,
    push,
    logger,
    now: options.now,
    waitUntil: (promise) => {
      void promise;
    },
  });
  const app = createApp(relay, logger);

  const server = serve({
    fetch: app.fetch,
    port: config.port,
  }) as Server;
  await new Promise<void>((resolve, reject) => {
    server.once("listening", resolve);
    server.once("error", reject);
  });

  const wss = new WebSocketServer({ noServer: true, maxPayload: 1024 });
  server.on("upgrade", (request, socket, head) => {
    const rejectUpgrade = (status: string) => {
      socket.write(`HTTP/1.1 ${status}\r\nConnection: close\r\n\r\n`);
      socket.destroy();
    };
    // Anything from the client can be malformed: a bad URL or a bad escape.
    let url: URL;
    let id: string;
    try {
      url = new URL(request.url ?? "/", "http://relay.local");
      const pair = PAIR_WAIT.exec(url.pathname);
      const req = REQUEST_WAIT.exec(url.pathname);
      if (request.method !== "GET" || (!pair && !req)) {
        rejectUpgrade("404 Not Found");
        return;
      }
      id = decodeURIComponent(((pair ?? req) as RegExpExecArray)[1] as string);
    } catch {
      rejectUpgrade("400 Bad Request");
      return;
    }
    const isPair = PAIR_WAIT.test(url.pathname);
    const started = performance.now();
    const pattern = isPair ? "/v1/pair/:c/wait" : "/v1/requests/:q/wait";
    wss.handleUpgrade(request, socket, head, (ws) => {
      const sink: WaitSink = {
        send: (message) => {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify(message));
          }
        },
        close: () => ws.close(1000),
      };
      let cancel: () => void = () => {};
      let closed = false;
      ws.on("message", () => {});
      ws.on("error", () => {});
      ws.on("close", () => {
        closed = true;
        cancel();
        logger.log("info", "ws", {
          method: "GET",
          path: pattern,
          status: 101,
          ms: Math.round(performance.now() - started),
        });
      });
      const attach = isPair
        ? relay.waitPair(id, sink)
        : relay.waitAnswer(
            id,
            url.searchParams.get("rid") ?? "",
            url.searchParams.get("token") ?? "",
            sink,
          );
      attach
        .then((c) => {
          cancel = c;
          if (closed) {
            c();
          }
        })
        .catch(() => {
          sink.send({ type: "error", error: "internal" });
          sink.close();
        });
    });
  });

  const sweeper = setInterval(() => {
    relay.sweep().catch(() => {
      logger.log("error", "sweep failed");
    });
  }, SWEEP_INTERVAL_MS);
  sweeper.unref();

  const port = (server.address() as AddressInfo).port;
  logger.log("info", "listening", { port });

  return {
    port,
    relay,
    close: async () => {
      clearInterval(sweeper);
      relay.close();
      for (const client of wss.clients) {
        client.terminate();
      }
      wss.close();
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      store.close();
    },
  };
}
