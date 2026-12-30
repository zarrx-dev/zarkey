import { type EntryDisplay, siteIndex } from "./entry-path";

type RowText = { title: string; sub: string };

/**
 * The text of an entry row of an Android app. Inside the app's own folder the entry
 * name stays on top and the app name takes the package's place below; everywhere
 * else the app name is the title.
 */
export function appRowText(
  row: RowText,
  base: string,
  entry: Pick<EntryDisplay, "path" | "title">,
  app: RowText | null,
): RowText {
  if (!app) return row;
  const parts = entry.path.split("/");
  const site = siteIndex(parts);
  if (site >= 0 && base === parts.slice(0, site + 1).join("/")) {
    return {
      title: row.title,
      sub: app.title + row.sub.slice(entry.title.length),
    };
  }
  // The folders the list is already inside are not repeated.
  return {
    title: app.title,
    sub: base ? app.sub.replace(`${base}/`, "") : app.sub,
  };
}
