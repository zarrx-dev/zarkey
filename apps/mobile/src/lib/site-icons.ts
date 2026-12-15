import { fetch } from "expo/fetch";
import { Directory, File } from "expo-file-system";
import { appPaths } from "./paths";

/**
 * Site icons, fetched once per domain straight from the site (never through an icon service)
 * and kept in the app's files folder. At most two requests per domain, 5 seconds, 200 KB, https
 * only. Per host: /apple-touch-icon.png, /favicon.ico, then the home page (first 256 KB) for the
 * icons it declares (at most 3 tried), then the same for each parent domain. One request at a
 * time per domain, at most CONCURRENCY domains at once. A domain that gave nothing is not asked
 * again for 7 days.
 */

const TIMEOUT_MS = 5000;
const MAX_BYTES = 200 * 1024;
const MAX_PAGE_BYTES = 256 * 1024;
const MAX_DECLARED = 3;
const MIN_BYTES = 60;
const RETRY_AFTER_MS = 7 * 24 * 60 * 60 * 1000;
const CONCURRENCY = 3;
/** v2: failures recorded by the older, fixed-path-only logic are ignored (and deleted). */
const FAILURES_FILE = "failures-v2.json";
const OLD_FAILURES_FILE = "failures.json";

const BLOCKED_SUFFIXES = [
  ".local",
  ".lan",
  ".internal",
  ".localhost",
  ".home",
  ".home.arpa",
  ".corp",
  ".intranet",
  ".test",
  ".invalid",
  ".example",
];

/** True for a public-looking multi-label name; false for IPs, localhost and private suffixes. */
export function isFetchableHost(host: string): boolean {
  if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(host)) return false;
  if (/^[0-9.]+$/.test(host)) return false;
  if (/^[a-z-]+$/.test(host.split(".").pop() ?? "")) {
    return !BLOCKED_SUFFIXES.some((suffix) => host.endsWith(suffix));
  }
  return false;
}

type Index = {
  files: Map<string, string>;
  failures: Record<string, number>;
};

let index: Index | null = null;
/** Bumped when the icons are deleted, so a download that was running does not write after it. */
let generation = 0;
let saveTimer: ReturnType<typeof setTimeout> | null = null;

function folder(): Directory {
  return new Directory(`file://${appPaths.icons}`);
}

function loadIndex(): Index {
  if (index) return index;
  const loaded: Index = { files: new Map(), failures: {} };
  index = loaded;
  try {
    const dir = folder();
    if (!dir.exists) return loaded;
    for (const item of dir.list()) {
      if (!(item instanceof File)) continue;
      if (item.name === OLD_FAILURES_FILE) {
        try {
          item.delete();
        } catch {
          // Ignored either way.
        }
        continue;
      }
      if (item.name === FAILURES_FILE) {
        const parsed: unknown = JSON.parse(item.textSync());
        if (parsed && typeof parsed === "object") {
          for (const [host, at] of Object.entries(parsed)) {
            if (typeof at === "number") loaded.failures[host] = at;
          }
        }
        continue;
      }
      const dot = item.name.lastIndexOf(".");
      if (dot > 0) loaded.files.set(item.name.slice(0, dot), item.uri);
    }
  } catch {
    // An unreadable folder just means nothing is cached yet.
  }
  return loaded;
}

function saveFailuresSoon(): void {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    try {
      const file = new File(`file://${appPaths.icons}/${FAILURES_FILE}`);
      file.create({ intermediates: true, overwrite: true });
      file.writeSync(JSON.stringify(loadIndex().failures));
    } catch {
      // Failures are only remembered in memory this time.
    }
  }, 2000);
}

function recordFailure(host: string): void {
  loadIndex().failures[host] = Date.now();
  saveFailuresSoon();
}

/** The saved icon of a host as a file uri, or null. */
export function cachedSiteIcon(host: string): string | null {
  return loadIndex().files.get(host) ?? null;
}

function recentlyFailed(host: string): boolean {
  const at = loadIndex().failures[host];
  return at !== undefined && Date.now() - at < RETRY_AFTER_MS;
}

type Sniffed = "png" | "jpg" | "gif" | "webp" | "ico";

/** What image the bytes are, judged by their first bytes; anything else (HTML, SVG) is refused. */
function sniff(bytes: Uint8Array): Sniffed | null {
  const at = (i: number) => bytes[i] ?? -1;
  if (at(0) === 0x89 && at(1) === 0x50 && at(2) === 0x4e && at(3) === 0x47) {
    return "png";
  }
  if (at(0) === 0xff && at(1) === 0xd8 && at(2) === 0xff) return "jpg";
  if (at(0) === 0x47 && at(1) === 0x49 && at(2) === 0x46) return "gif";
  if (
    at(0) === 0x52 &&
    at(1) === 0x49 &&
    at(2) === 0x46 &&
    at(3) === 0x46 &&
    at(8) === 0x57 &&
    at(9) === 0x45 &&
    at(10) === 0x42 &&
    at(11) === 0x50
  ) {
    return "webp";
  }
  if (at(0) === 0 && at(1) === 0 && at(2) === 1 && at(3) === 0) return "ico";
  return null;
}

/**
 * One GET with the 5 second timeout and https-only (also after redirects). Reads at most
 * `maxBytes`: with `truncate` the body is cut there and returned, otherwise it is refused.
 */
async function getBytes(
  url: string,
  accept: string,
  maxBytes: number,
  truncate: boolean,
): Promise<{ bytes: Uint8Array; finalUrl: string; type: string } | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const response = await fetch(url, {
      signal: controller.signal,
      headers: { Accept: accept },
    });
    if (!response.ok || !response.url.startsWith("https://")) return null;
    const length = Number(response.headers.get("content-length") ?? 0);
    if (!truncate && length > maxBytes) return null;
    const reader = response.body?.getReader();
    if (!reader) return null;
    const chunks: Uint8Array[] = [];
    let total = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.length;
      chunks.push(value);
      if (total > maxBytes) {
        if (!truncate) {
          controller.abort();
          return null;
        }
        break;
      }
    }
    const size = Math.min(total, maxBytes);
    const bytes = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) {
      if (offset >= size) break;
      const part =
        chunk.length > size - offset ? chunk.subarray(0, size - offset) : chunk;
      bytes.set(part, offset);
      offset += part.length;
    }
    if (total > maxBytes) controller.abort();
    return {
      bytes,
      finalUrl: response.url,
      type: (response.headers.get("content-type") ?? "").toLowerCase(),
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function download(
  url: string,
): Promise<{ bytes: Uint8Array; ext: Sniffed } | null> {
  const got = await getBytes(url, "image/*", MAX_BYTES, false);
  if (!got || got.bytes.length < MIN_BYTES) return null;
  const ext = sniff(got.bytes);
  return ext ? { bytes: got.bytes, ext } : null;
}

/** The home page of a host: its first 256 KB as text and the url it ended at (https only). */
async function fetchPage(
  host: string,
): Promise<{ html: string; url: string } | null> {
  const got = await getBytes(
    `https://${host}/`,
    "text/html,application/xhtml+xml",
    MAX_PAGE_BYTES,
    true,
  );
  if (!got || (got.type && !/html|xml/.test(got.type))) return null;
  try {
    return { html: new TextDecoder().decode(got.bytes), url: got.finalUrl };
  } catch {
    return null;
  }
}

const TWO_PART_SUFFIXES = new Set([
  "co.in",
  "org.in",
  "net.in",
  "gov.in",
  "ac.in",
  "co.uk",
  "org.uk",
  "ac.uk",
  "com.au",
  "net.au",
  "org.au",
  "co.jp",
  "com.br",
  "co.nz",
  "com.sg",
  "com.my",
  "co.za",
]);

/**
 * The parent of a host: its leftmost label dropped, or null when that would leave only a public
 * suffix (or less than two labels). Knows a short list of two-part suffixes such as co.in.
 * Examples: old.alkibriya.in -> alkibriya.in; a.b.example.com -> b.example.com;
 * example.com -> null; foo.co.in -> null; shop.foo.co.uk -> foo.co.uk.
 */
export function parentDomain(host: string): string | null {
  const labels = host.toLowerCase().split(".");
  const last2 = labels.slice(-2).join(".");
  const suffixLength = TWO_PART_SUFFIXES.has(last2) ? 2 : 1;
  if (labels.length - 1 < suffixLength + 1) return null;
  return labels.slice(1).join(".");
}

/** Resolves an href against a https page url; null for anything that is not https. */
function resolveHttps(href: string, pageUrl: string): string | null {
  const text = href.trim();
  if (!text) return null;
  const page = /^(https:\/\/[^/?#]+)([^?#]*)/i.exec(pageUrl);
  if (!page) return null;
  const origin = page[1] ?? "";
  const pagePath = page[2] || "/";
  let url: string;
  if (/^[a-z][a-z0-9+.-]*:/i.test(text)) {
    if (!/^https:\/\//i.test(text)) return null;
    url = text;
  } else if (text.startsWith("//")) {
    url = `https:${text}`;
  } else if (text.startsWith("/")) {
    url = origin + text;
  } else if (text.startsWith("?") || text.startsWith("#")) {
    return null;
  } else {
    url = origin + pagePath.slice(0, pagePath.lastIndexOf("/") + 1) + text;
  }
  const match = /^(https:\/\/[^/?#]+)([^?#]*)(\?[^#]*)?/i.exec(url);
  if (!match) return null;
  const segments: string[] = [];
  const parts = (match[2] || "/").split("/").slice(1);
  for (const [i, part] of parts.entries()) {
    if (part === "..") segments.pop();
    else if (part !== ".") segments.push(part);
    else if (i === parts.length - 1) segments.push("");
  }
  return `${match[1]}/${segments.join("/")}${match[3] ?? ""}`;
}

/**
 * The icons a home page declares, best first, as absolute https urls (SVG and data: skipped,
 * since the tile draws files with Image). Order: apple-touch-icon, then the largest `sizes`,
 * then PNG over ICO over other formats, then page order.
 * Example: declaredIcons('<link rel="icon" type="image/png" href="/a.png">', "https://x.in/")
 * -> ["https://x.in/a.png"]; rel="shortcut icon" href=favicon.ico (no quotes) also matches.
 */
export function declaredIcons(html: string, pageUrl: string): string[] {
  const found: {
    url: string;
    apple: number;
    size: number;
    kind: number;
    at: number;
  }[] = [];
  const tags = html.match(/<link\b[^>]*>/gi) ?? [];
  for (const tag of tags) {
    const attrs: Record<string, string> = {};
    const pattern =
      /([^\s"'<>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g;
    for (const m of tag.slice(5).matchAll(pattern)) {
      const name = (m[1] ?? "").toLowerCase();
      if (!(name in attrs)) attrs[name] = m[2] ?? m[3] ?? m[4] ?? "";
    }
    const rel = (attrs.rel ?? "").toLowerCase().split(/\s+/);
    const apple = rel.some((r) => r.startsWith("apple-touch-icon"));
    if (!apple && !rel.includes("icon")) continue;
    const href = (attrs.href ?? "").replace(/&amp;/gi, "&");
    const url = resolveHttps(href, pageUrl);
    if (!url) continue;
    const path = (url.split(/[?#]/)[0] ?? "").toLowerCase();
    const type = (attrs.type ?? "").toLowerCase();
    if (type.includes("svg") || path.endsWith(".svg")) continue;
    let size = 0;
    for (const s of (attrs.sizes ?? "").toLowerCase().matchAll(/(\d+)x\d+/g)) {
      size = Math.max(size, Number(s[1]));
    }
    const kind =
      type.includes("png") || path.endsWith(".png")
        ? 3
        : type.includes("icon") || path.endsWith(".ico")
          ? 2
          : 1;
    if (found.some((f) => f.url === url)) continue;
    found.push({ url, apple: apple ? 1 : 0, size, kind, at: found.length });
  }
  found.sort(
    (a, b) =>
      b.apple - a.apple || b.size - a.size || b.kind - a.kind || a.at - b.at,
  );
  return found.map((f) => f.url);
}

/** Everything tried for one host: the two fixed paths, then the icons its home page declares. */
async function iconOfHost(
  host: string,
  started: number,
): Promise<{ bytes: Uint8Array; ext: Sniffed } | null> {
  const fixed = [
    `https://${host}/apple-touch-icon.png`,
    `https://${host}/favicon.ico`,
  ];
  for (const url of fixed) {
    const found = await download(url);
    if (found) return found;
    if (started !== generation) return null;
  }
  const page = await fetchPage(host);
  if (!page || started !== generation) return null;
  const candidates = declaredIcons(page.html, page.url)
    .filter((url) => !fixed.includes(url))
    .slice(0, MAX_DECLARED);
  for (const url of candidates) {
    const found = await download(url);
    if (found) return found;
    if (started !== generation) return null;
  }
  return null;
}

async function fetchIcon(host: string): Promise<string | null> {
  const started = generation;
  let found: { bytes: Uint8Array; ext: Sniffed } | null = null;
  // The host itself, then each parent domain, until one has an icon.
  for (
    let candidate: string | null = host;
    candidate && !found;
    candidate = parentDomain(candidate)
  ) {
    found = await iconOfHost(candidate, started);
    if (started !== generation) return null;
  }
  if (started !== generation) return null;
  if (!found) {
    recordFailure(host);
    return null;
  }
  try {
    const file = new File(`file://${appPaths.icons}/${host}.${found.ext}`);
    file.create({ intermediates: true, overwrite: true });
    file.writeSync(found.bytes);
    loadIndex().files.set(host, file.uri);
    return file.uri;
  } catch {
    recordFailure(host);
    return null;
  }
}

type Job = { host: string; listeners: Set<(uri: string | null) => void> };

const jobs = new Map<string, Job>();
const waiting: Job[] = [];
let running = 0;

function pump(): void {
  while (running < CONCURRENCY) {
    const job = waiting.shift();
    if (!job) return;
    // Nobody is showing this icon any more, so it is not worth a request.
    if (job.listeners.size === 0) {
      jobs.delete(job.host);
      continue;
    }
    running += 1;
    void fetchIcon(job.host).then((uri) => {
      running -= 1;
      jobs.delete(job.host);
      for (const listener of job.listeners) listener(uri);
      pump();
    });
  }
}

/**
 * Asks for the icon of a host in the background and calls `onDone` with the saved file uri, or
 * null when there is none. Does nothing for hosts that were tried lately. Returns a function that
 * withdraws the request (a request nobody waits for is dropped before it starts).
 */
export function requestSiteIcon(
  host: string,
  onDone: (uri: string | null) => void,
): () => void {
  if (!isFetchableHost(host) || recentlyFailed(host)) return () => {};
  const known = cachedSiteIcon(host);
  if (known) {
    onDone(known);
    return () => {};
  }
  let job = jobs.get(host);
  if (!job) {
    job = { host, listeners: new Set() };
    jobs.set(host, job);
    waiting.push(job);
  }
  const current = job;
  current.listeners.add(onDone);
  pump();
  return () => {
    current.listeners.delete(onDone);
  };
}

/** A saved icon that would not draw: forget it and do not ask again for a while. */
export function reportBrokenSiteIcon(host: string): void {
  const uri = loadIndex().files.get(host);
  loadIndex().files.delete(host);
  try {
    if (uri) new File(uri).delete();
  } catch {
    // Already gone.
  }
  recordFailure(host);
}

/** Deletes every downloaded icon and what was remembered about failures. */
export function clearSiteIcons(): void {
  generation += 1;
  waiting.length = 0;
  jobs.clear();
  if (saveTimer) {
    clearTimeout(saveTimer);
    saveTimer = null;
  }
  index = { files: new Map(), failures: {} };
  try {
    const dir = folder();
    if (dir.exists) dir.delete();
  } catch {
    // Nothing left to delete.
  }
}
