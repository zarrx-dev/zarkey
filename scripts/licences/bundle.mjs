// THIRD-PARTY-LICENCES.txt for a JavaScript bundle (extension and relay).

import { jsEntries } from "./js.mjs";
import {
  assetRows,
  failOnProblems,
  formatNotices,
  mergeRows,
  textStore,
} from "./lib.mjs";

/** The file's content for the absolute module paths of a bundle. */
export function bundleNotices({ title, modules, assets }) {
  const problems = [];
  const entries = jsEntries({ modules }, problems);
  failOnProblems(problems);
  const store = textStore();
  const libraries = mergeRows(entries, store);
  const data = assets ? assetRows(assets, store) : [];
  return formatNotices(
    title,
    [
      { heading: "Libraries", rows: libraries },
      { heading: "Fonts and data", rows: data },
    ],
    store.texts,
  );
}
