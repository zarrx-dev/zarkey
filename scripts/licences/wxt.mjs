// Puts THIRD-PARTY-LICENCES.txt into every built extension, from the modules
// Vite really bundled into it.

import { writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { bundleNotices } from "./bundle.mjs";

export function licenceCollector(extensionDir) {
  const modules = new Set();
  const plugin = {
    name: "zarkey-licences",
    generateBundle(_options, bundle) {
      for (const chunk of Object.values(bundle)) {
        if (chunk.type !== "chunk") continue;
        for (const id of Object.keys(chunk.modules)) modules.add(id);
      }
    },
  };

  return {
    plugin,
    write(outDir) {
      const paths = [...modules].map((id) => {
        // Vite adds code of its own under virtual ids.
        if (/^\0?vite[/]/.test(id)) {
          const require = createRequire(join(extensionDir, "package.json"));
          const wxt = createRequire(require.resolve("wxt"));
          return join(
            dirname(wxt.resolve("vite/package.json")),
            "package.json",
          );
        }
        return id.split("?")[0];
      });
      const text = bundleNotices({
        title: "Third-party software in the Zarkey browser extension",
        modules: paths.filter((p) => !p.startsWith("\0")),
        assets: "extension",
      });
      writeFileSync(join(outDir, "THIRD-PARTY-LICENCES.txt"), text);
      modules.clear();
    },
  };
}
