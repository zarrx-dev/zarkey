/**
 * IndexNow for the production deploy: tell Bing and the other IndexNow search engines about pages that are
 * new, changed or removed in this deploy, never the whole site.
 *
 *   node scripts/indexnow.ts manifest <dist>                 write <dist>/page-hashes.json
 *   node scripts/indexnow.ts submit <dist> <previous.json>   send the changed URLs (needs INDEXNOW_KEY)
 *
 * A failed submission only prints a warning and exits 0: it never fails the deploy.
 */
import { createHash } from "node:crypto";
import { readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

export const HOST = "zarkey.zarrx.com";
const ENDPOINT = "https://api.indexnow.org/indexnow";
const MANIFEST = "page-hashes.json";

export type PageHashes = Record<string, string>;

async function htmlFiles(dir: string): Promise<string[]> {
  const found: string[] = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) found.push(...(await htmlFiles(full)));
    else if (entry.name.endsWith(".html")) found.push(full);
  }
  return found;
}

/** URL path of a built HTML file: dist/docs/index.html is /docs, dist/index.html is /. */
export function urlPathOf(dist: string, file: string): string {
  const rel = path.relative(dist, file).split(path.sep).join("/");
  const clean = rel.replace(/(^|\/)index\.html$/, "").replace(/\.html$/, "");
  return `/${clean}`;
}

/** A hash of every public page. The 404 page is not a URL to submit. */
export async function pageHashes(dist: string): Promise<PageHashes> {
  const out: PageHashes = {};
  for (const file of await htmlFiles(dist)) {
    const url = urlPathOf(dist, file);
    if (url === "/404") continue;
    out[url] = createHash("sha256")
      .update(await readFile(file))
      .digest("hex");
  }
  return out;
}

/** Absolute URLs of pages that are new, changed or removed between two deploys. */
export function changedUrls(
  previous: PageHashes,
  next: PageHashes,
  host = HOST,
): string[] {
  const changed = new Set<string>();
  for (const [url, hash] of Object.entries(next))
    if (previous[url] !== hash) changed.add(url);
  for (const url of Object.keys(previous)) if (!(url in next)) changed.add(url);
  return [...changed]
    .sort()
    .map((url) => `https://${host}${url === "/" ? "/" : url}`);
}

export interface Submission {
  host: string;
  key: string;
  keyLocation: string;
  urlList: string[];
}

export function buildSubmission(
  key: string,
  urls: string[],
  host = HOST,
): Submission {
  return {
    host,
    key,
    keyLocation: `https://${host}/${key}.txt`,
    urlList: urls,
  };
}

async function readJson(file: string): Promise<PageHashes> {
  try {
    return JSON.parse(await readFile(file, "utf8")) as PageHashes;
  } catch {
    return {};
  }
}

async function main(): Promise<void> {
  const [command, dist, previousFile] = process.argv.slice(2);
  if (!command || !dist)
    throw new Error(
      "usage: indexnow.ts manifest <dist> | submit <dist> <previous.json>",
    );
  const next = await pageHashes(dist);
  if (command === "manifest") {
    await writeFile(
      path.join(dist, MANIFEST),
      `${JSON.stringify(next, null, 2)}\n`,
    );
    console.log(`Wrote ${MANIFEST} for ${Object.keys(next).length} pages`);
    return;
  }
  const key = process.env["INDEXNOW_KEY"];
  if (!key) {
    console.log("INDEXNOW_KEY is not set: nothing submitted.");
    return;
  }
  const urls = changedUrls(
    previousFile ? await readJson(previousFile) : {},
    next,
  );
  if (urls.length === 0) {
    console.log("No pages changed: nothing submitted.");
    return;
  }
  try {
    const response = await fetch(ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/json; charset=utf-8" },
      body: JSON.stringify(buildSubmission(key, urls)),
    });
    console.log(`IndexNow answered ${response.status} for ${urls.length} URLs`);
    if (!response.ok)
      console.log(`::warning::IndexNow answered ${response.status}`);
  } catch (error) {
    console.log(
      `::warning::IndexNow submission failed: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(import.meta.filename)
) {
  main().catch((error: unknown) => {
    console.log(
      `::warning::IndexNow script failed: ${error instanceof Error ? error.message : String(error)}`,
    );
  });
}
