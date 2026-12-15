// Container entrypoint: packs the built extension into a signed CRX3 with the
// key from EXTENSION_KEY_B64, writes the auto-update manifest, then serves it.
// The key only ever lives in env and on tmpfs, never in the image.

import { createHash, createPublicKey } from "node:crypto";
import { createReadStream } from "node:fs";
import { chmod, readFile, stat, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { createRequire } from "node:module";

const SRC = process.env.EXT_SRC ?? "/app/extension";
const OUT = process.env.EXT_OUT ?? "/srv";
const KEY_PATH = process.env.EXT_KEY_PATH ?? "/tmp/zarkey-ext.pem";
const PORT = Number(process.env.PORT ?? 8080);
const PUBLIC_BASE =
  process.env.EXT_PUBLIC_BASE ?? "https://zarkey-ext.zarrx.com";

const fail = (msg) => {
  console.error(`zarkey-ext: ${msg}`);
  process.exit(1);
};

const b64 = process.env.EXTENSION_KEY_B64?.trim();
if (!b64)
  fail("EXTENSION_KEY_B64 is not set (base64 of a PEM RSA private key)");
const pem = Buffer.from(b64, "base64").toString("utf8");
if (!pem.includes("PRIVATE KEY")) {
  fail("EXTENSION_KEY_B64 does not decode to a PEM private key");
}
delete process.env.EXTENSION_KEY_B64;

await writeFile(KEY_PATH, pem, { mode: 0o600 });
await chmod(KEY_PATH, 0o600);

// Extension ID: first 32 hex chars of SHA-256(DER public key), 0-f mapped to a-p.
let id;
try {
  const der = createPublicKey(pem).export({ type: "spki", format: "der" });
  id = createHash("sha256")
    .update(der)
    .digest("hex")
    .slice(0, 32)
    .replace(/[0-9a-f]/g, (c) =>
      String.fromCharCode(97 + Number.parseInt(c, 16)),
    );
} catch {
  fail("EXTENSION_KEY_B64 is not a usable RSA private key");
}

const manifest = JSON.parse(await readFile(`${SRC}/manifest.json`, "utf8"));
const version = manifest.version;
if (!version) fail("built manifest has no version");

const require = createRequire(import.meta.url);
const crx3 = require("crx3");
await crx3([`${SRC}/manifest.json`], {
  keyPath: KEY_PATH,
  crxPath: `${OUT}/zarkey.crx`,
});

const xml = `<?xml version="1.0" encoding="UTF-8"?>
<gupdate xmlns="http://www.google.com/update2/response" protocol="2.0">
  <app appid="${id}">
    <updatecheck codebase="${PUBLIC_BASE}/zarkey.crx" version="${version}" />
  </app>
</gupdate>
`;
await writeFile(`${OUT}/updates.xml`, xml);
await writeFile(`${OUT}/id.txt`, `${id}\n`);
console.log(`zarkey-ext: packed version ${version}, id ${id}`);

const FILES = {
  "/zarkey.crx": ["zarkey.crx", "application/x-chrome-extension"],
  "/updates.xml": ["updates.xml", "text/xml"],
  "/id.txt": ["id.txt", "text/plain; charset=utf-8"],
};

createServer(async (req, res) => {
  const url = (req.url ?? "/").split("?")[0];
  if (req.method !== "GET" && req.method !== "HEAD") {
    res.writeHead(405, { Allow: "GET, HEAD" }).end();
    return;
  }
  if (url === "/health") {
    res
      .writeHead(200, {
        "Content-Type": "text/plain",
        "Cache-Control": "no-cache",
      })
      .end("ok");
    return;
  }
  const entry = Object.hasOwn(FILES, url) ? FILES[url] : undefined;
  if (!entry) {
    res.writeHead(404).end();
    return;
  }
  const [name, type] = entry;
  try {
    const { size } = await stat(`${OUT}/${name}`);
    res.writeHead(200, {
      "Content-Type": type,
      "Content-Length": size,
      "Cache-Control": "no-cache",
      "X-Content-Type-Options": "nosniff",
    });
    if (req.method === "HEAD") {
      res.end();
      return;
    }
    createReadStream(`${OUT}/${name}`).pipe(res);
  } catch {
    res.writeHead(500).end();
  }
}).listen(PORT, "0.0.0.0", () => {
  console.log(`zarkey-ext: serving ${OUT} on :${PORT}`);
});
