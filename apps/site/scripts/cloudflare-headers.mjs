import { createHash } from "node:crypto";
import { readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

/** Every .html file under a directory. */
async function htmlFiles(dir) {
  const found = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) found.push(...(await htmlFiles(full)));
    else if (entry.name.endsWith(".html")) found.push(full);
  }
  return found;
}

/** SHA-256 hashes of the inline scripts that run (not data blocks such as JSON-LD). */
async function inlineScriptHashes(dir) {
  const hashes = new Set();
  const pattern = /<script(?![^>]*\bsrc=)([^>]*)>([\s\S]*?)<\/script>/g;
  for (const file of await htmlFiles(dir)) {
    const html = await readFile(file, "utf8");
    for (const [, attrs, body] of html.matchAll(pattern)) {
      if (
        /type=["']?application\/(ld\+)?json/.test(attrs) ||
        body.trim() === ""
      )
        continue;
      hashes.add(
        `'sha256-${createHash("sha256").update(body).digest("base64")}'`,
      );
    }
  }
  return [...hashes].sort();
}

/** Writes dist/_headers for Cloudflare Pages: caching, security headers, a Content-Security-Policy and noindex for previews. */
export function cloudflareHeaders() {
  return {
    name: "cloudflare-headers",
    hooks: {
      "astro:build:done": async ({ dir }) => {
        const outDir = fileURLToPath(dir);
        const hashes = await inlineScriptHashes(outDir);
        const csp = [
          "default-src 'self'",
          `script-src ${["'self'", "'wasm-unsafe-eval'", ...hashes].join(" ")}`,
          "style-src 'self'",
          // Starlight sets icon sizes and the search dialog with style attributes. Style elements stay blocked.
          "style-src-attr 'unsafe-inline'",
          "img-src 'self' data:",
          "font-src 'self'",
          "connect-src 'self'",
          "manifest-src 'self'",
          "worker-src 'self'",
          "object-src 'none'",
          "base-uri 'self'",
          "form-action 'self'",
          "frame-ancestors 'none'",
        ].join("; ");
        const text = `/*
  Content-Security-Policy: ${csp}
  Strict-Transport-Security: max-age=31536000; includeSubDomains
  X-Content-Type-Options: nosniff
  X-Frame-Options: DENY
  Referrer-Policy: strict-origin-when-cross-origin
  Cross-Origin-Opener-Policy: same-origin
  Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()

# Hashed files never change. HTML and the other files keep Cloudflare Pages' default: revalidate on every request.
/_astro/*
  Cache-Control: public, max-age=31536000, immutable

# Preview deployments on *.pages.dev are never indexed.
https://:project.pages.dev/*
  X-Robots-Tag: noindex
`;
        await writeFile(path.join(outDir, "_headers"), text);
      },
    },
  };
}
