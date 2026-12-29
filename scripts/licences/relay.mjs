// Writes the relay's licence file from what esbuild put in the bundle:
//   node relay.mjs <esbuild metafile> <output file>

import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { bundleNotices } from "./bundle.mjs";

const [metafile, output] = process.argv.slice(2);
if (!metafile || !output) {
  throw new Error("usage: relay.mjs <esbuild metafile> <output file>");
}
const meta = JSON.parse(readFileSync(metafile, "utf8"));
// Only inputs that left code in the output; their paths are relative to the
// directory esbuild ran in.
const modules = Object.values(meta.outputs).flatMap((out) =>
  Object.entries(out.inputs)
    .filter(([, input]) => input.bytesInOutput > 0)
    .map(([path]) => resolve(path)),
);
const text = bundleNotices({
  title: "Third-party software in the Zarkey relay",
  modules,
});
writeFileSync(output, text);
console.log(`Licences -> ${output} (${Math.round(text.length / 1024)} KiB)`);
