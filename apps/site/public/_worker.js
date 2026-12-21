const UMAMI = "https://analytics.zarrx.com";
const WEBSITE_ID = "e7928bfa-e34d-45eb-b8f3-6423a2dbc322";
const MAX_BODY = 16 * 1024;
const TIMEOUT_MS = 5000;

const noContent = () => new Response(null, { status: 204 });

async function serveScript(ctx) {
  const cache = caches.default;
  const key = new Request(`${UMAMI}/script.js`, { method: "GET" });
  try {
    const hit = await cache.match(key);
    if (hit) return hit;
    const upstream = await fetch(key, {
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!upstream.ok) throw new Error(`upstream ${upstream.status}`);
    const body = await upstream.text();
    const res = new Response(body, {
      status: 200,
      headers: {
        "content-type": "application/javascript; charset=utf-8",
        "cache-control": "public, max-age=86400",
      },
    });
    ctx.waitUntil(cache.put(key, res.clone()));
    return res;
  } catch {
    return new Response("", {
      status: 200,
      headers: { "content-type": "application/javascript; charset=utf-8" },
    });
  }
}

function clientIp(request) {
  const h = request.headers;
  const direct = h.get("cf-connecting-ip") || h.get("x-real-ip");
  if (direct) return direct.trim();
  const xff = h.get("x-forwarded-for");
  if (xff) {
    const parts = xff.split(",");
    return parts[parts.length - 1].trim();
  }
  return "";
}

async function collect(request) {
  try {
    const text = await request.text();
    if (text.length > MAX_BODY) return noContent();

    const data = JSON.parse(text);
    if (!data || typeof data !== "object") return noContent();
    if (data.type !== "event" && data.type !== "identify") return noContent();
    const payload = data.payload;
    if (!payload || typeof payload !== "object") return noContent();
    if (payload.website !== WEBSITE_ID) return noContent();

    delete payload.ip;
    delete payload.userAgent;
    const ip = clientIp(request);
    if (ip) payload.ip = ip;
    const ua = request.headers.get("user-agent");
    if (ua) payload.userAgent = ua;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    try {
      const headers = { "content-type": "application/json" };
      if (ua) headers["user-agent"] = ua;
      const sessionCache = request.headers.get("x-umami-cache");
      if (sessionCache) headers["x-umami-cache"] = sessionCache;
      const upstream = await fetch(`${UMAMI}/api/send`, {
        method: "POST",
        headers,
        body: JSON.stringify(data),
        signal: controller.signal,
      });
      const body = await upstream.text();
      if (!upstream.ok) return noContent();
      return new Response(body, {
        status: upstream.status,
        headers: {
          "content-type":
            upstream.headers.get("content-type") || "application/json",
        },
      });
    } finally {
      clearTimeout(timer);
    }
  } catch {
    return noContent();
  }
}

export default {
  async fetch(request, env, ctx) {
    try {
      const { pathname } = new URL(request.url);
      if (pathname === "/u/script.js" && request.method === "GET")
        return await serveScript(ctx);
      if (pathname === "/u/api/send" && request.method === "POST")
        return await collect(request);
    } catch {
      // fall through to static assets
    }
    return env.ASSETS.fetch(request);
  },
};
