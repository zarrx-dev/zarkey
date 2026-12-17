import type { APIRoute } from "astro";
import { getAllPages, type PageMeta } from "../lib/pages";
import { absoluteUrl, SITE_DESCRIPTION, SITE_NAME } from "../lib/site";

function section(title: string, pages: PageMeta[]): string {
  if (pages.length === 0) return "";
  const lines = pages.map(
    (p) => `- [${p.title}](${absoluteUrl(p.path)}): ${p.description}`,
  );
  return `## ${title}\n\n${lines.join("\n")}\n`;
}

/** llms.txt, generated from the same page list as the share images. */
export const GET: APIRoute = async () => {
  const pages = await getAllPages();
  const by = (s: PageMeta["section"]): PageMeta[] =>
    pages.filter((p) => p.section === s);
  const body = [
    `# ${SITE_NAME}\n`,
    `> ${SITE_DESCRIPTION}\n`,
    section("Site", by("Site")),
    section("Docs", by("Docs")),
    section("Legal", by("Legal")),
  ]
    .filter(Boolean)
    .join("\n");
  return new Response(body, {
    headers: { "Content-Type": "text/plain; charset=utf-8" },
  });
};
