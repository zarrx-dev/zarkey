import { scans } from "../lib/page/fill.ts";
import { SCANS_KEY } from "../lib/page-scan.ts";

// The scans behind a fill. Injected by page-scan.ts into the tab being filled,
// each time, and never registered. An unlisted script, like save.ts.
export default defineUnlistedScript(() => {
  Object.assign(globalThis, { [SCANS_KEY]: scans });
});
