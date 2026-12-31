import { watchBoxes } from "../lib/box-watch.ts";

// The icon and dropdown in login boxes. Registered at runtime, only while "Show
// in login boxes" is on. An unlisted script, like save.ts.
export default defineUnlistedScript(() => {
  watchBoxes();
});
