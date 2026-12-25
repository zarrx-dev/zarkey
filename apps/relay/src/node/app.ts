import {
  RELAY_MIN_PROTOCOL,
  RELAY_PROTOCOL,
  RelayInfo,
} from "@zarkey/protocol";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { cors } from "hono/cors";
import { routePath } from "hono/route";
import type { ContentfulStatusCode } from "hono/utils/http-status";
// The bundler inlines this, so the built file and the Docker image need no package.json at run time.
import pkg from "../../package.json" with { type: "json" };
import type { Relay } from "../core/relay.ts";
import { type Logger, RelayError } from "../core/types.ts";

export const MAX_BODY_BYTES = 32 * 1024;

const INFO: RelayInfo = RelayInfo.parse({
  service: "zarkey-relay",
  protocol: RELAY_PROTOCOL,
  minProtocol: RELAY_MIN_PROTOCOL,
  version: pkg.version,
});

async function readJson(request: Request): Promise<unknown> {
  try {
    return await request.json();
  } catch {
    throw new RelayError(400, "bad_request");
  }
}

/** The HTTP routes. WebSocket waits are handled in server.ts. */
export function createApp(relay: Relay, logger: Logger): Hono {
  const app = new Hono();

  app.use(
    "*",
    cors({
      origin: "*",
      allowMethods: ["GET", "POST", "DELETE"],
      allowHeaders: ["content-type"],
    }),
  );

  // Logs method, route pattern, status and duration only.
  app.use("*", async (c, next) => {
    const started = performance.now();
    await next();
    logger.log("info", "http", {
      method: c.req.method,
      path: routePath(c, -1),
      status: c.res.status,
      ms: Math.round(performance.now() - started),
    });
  });

  app.use(
    "/v1/*",
    bodyLimit({
      maxSize: MAX_BODY_BYTES,
      onError: (c) => c.json({ error: "too_large" }, 413),
    }),
  );

  app.get("/health", (c) => c.json({ ok: true }));

  app.get("/v1/info", (c) => c.json(INFO));

  app.post("/v1/pair/hello", async (c) => {
    await relay.pairHello(await readJson(c.req.raw));
    return c.json({ ok: true }, 201);
  });

  app.get("/v1/pair/:c/hello", async (c) => {
    return c.json({ env: await relay.getHello(c.req.param("c")) });
  });

  app.post("/v1/pair/phone", async (c) => {
    await relay.pairPhone(await readJson(c.req.raw));
    return c.json({ ok: true }, 201);
  });

  app.get("/v1/pair/:c/wait", (c) =>
    c.json({ error: "upgrade_required" }, 426),
  );

  app.post("/v1/pairings", async (c) => {
    await relay.register(await readJson(c.req.raw));
    return c.json({ ok: true }, 201);
  });

  app.post("/v1/pairings/push", async (c) => {
    await relay.updatePush(await readJson(c.req.raw));
    return c.json({ ok: true });
  });

  app.delete("/v1/pairings", async (c) => {
    await relay.removePairing(await readJson(c.req.raw));
    return c.json({ ok: true });
  });

  app.post("/v1/pairings/expiry", async (c) => {
    await relay.setExpiry(await readJson(c.req.raw));
    return c.json({ ok: true });
  });

  app.get("/v1/pairings/status", async (c) => {
    const status = await relay.status(
      c.req.query("rid") ?? "",
      c.req.query("token") ?? "",
    );
    return c.json(status);
  });

  app.post("/v1/requests", async (c) => {
    await relay.postRequest(await readJson(c.req.raw));
    return c.json({ ok: true }, 202);
  });

  app.delete("/v1/requests", async (c) => {
    await relay.cancelRequest(await readJson(c.req.raw));
    return c.json({ ok: true });
  });

  app.get("/v1/requests/:q/wait", (c) =>
    c.json({ error: "upgrade_required" }, 426),
  );

  app.get("/v1/requests/:q", async (c) => {
    const env = await relay.getRequest(
      c.req.param("q"),
      c.req.query("rid") ?? "",
      c.req.query("token") ?? "",
    );
    return c.json({ env });
  });

  app.post("/v1/answers", async (c) => {
    await relay.postAnswer(await readJson(c.req.raw));
    return c.json({ ok: true }, 201);
  });

  app.post("/v1/progress", async (c) => {
    await relay.postProgress(await readJson(c.req.raw));
    return c.json({ ok: true });
  });

  app.notFound((c) => c.json({ error: "not_found" }, 404));

  app.onError((error, c) => {
    if (error instanceof RelayError) {
      return c.json(
        { error: error.code },
        error.status as ContentfulStatusCode,
      );
    }
    logger.log("error", "unhandled", { name: error.name });
    return c.json({ error: "internal" }, 500);
  });

  return app;
}
