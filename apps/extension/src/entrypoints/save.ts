import { watchPage } from "../lib/page-watch.ts";

// Offers to save a login after it is submitted. Registered at runtime, only
// while "Offer to save logins" is on. An unlisted script, not WXT's content
// script, whose wrapper announces the extension to the page.
export default defineUnlistedScript(() => {
  watchPage();
});
