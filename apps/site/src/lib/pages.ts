import { getCollection } from "astro:content";
import { absoluteUrl, SITE_DESCRIPTION, SITE_NAME, SITE_TAGLINE } from "./site";

/** One public page, as the share images and llms.txt describe it. */
export interface PageMeta {
  /** Path without a trailing slash; "/" for the home page. */
  path: string;
  title: string;
  description: string;
  /** Short text for the share image headline. */
  headline: string;
  /** Call to action drawn in the share image. */
  cta: string;
  section: "Site" | "Docs" | "Legal";
}

/** Pages written as Astro pages. Docs and legal pages come from their content collections. */
export const STATIC_PAGES: readonly PageMeta[] = [
  {
    path: "/",
    title: `${SITE_NAME}: ${SITE_TAGLINE}`,
    description: SITE_DESCRIPTION,
    headline: SITE_TAGLINE,
    cta: "Try it in your browser",
    section: "Site",
  },
  {
    path: "/try",
    title: `Try a ${SITE_NAME} sign-in`,
    description:
      "Try a Zarkey sign-in in your browser: match the number on the phone and approve with a fingerprint. Simulated, so nothing leaves the page.",
    headline: `Try ${SITE_NAME}`,
    cta: "Try it in your browser",
    section: "Site",
  },
  {
    path: "/support",
    title: "Support",
    description:
      "Get help with Zarkey by email, report a bug or a security issue, and read answers to common questions. No account needed.",
    headline: "Support",
    cta: "zarkey@zarrx.com",
    section: "Site",
  },
];

/** Every public page: the static ones, the docs and the legal pages. */
export async function getAllPages(): Promise<PageMeta[]> {
  const docs = await getCollection("docs");
  const legal = await getCollection("legal");
  const fromDocs: PageMeta[] = docs.map((entry) => ({
    path: `/${entry.id}`,
    title: entry.data.title,
    description:
      entry.data.description ?? `${entry.data.title}: ${SITE_NAME} docs`,
    headline: entry.data.title,
    cta: "Read the docs",
    section: "Docs",
  }));
  const fromLegal: PageMeta[] = legal.map((entry) => ({
    path: `/${entry.id}`,
    title: entry.data.title,
    description: entry.data.description ?? `${entry.data.title}: ${SITE_NAME}`,
    headline: entry.data.title,
    cta: "Read the full text",
    section: "Legal",
  }));
  return [...STATIC_PAGES, ...fromDocs, ...fromLegal];
}

/** Path of the share image for a page path. */
export function ogImagePath(path: string): string {
  const slug =
    path === "/" ? "index" : path.replace(/^\//, "").replace(/\/$/, "");
  return `/og/${slug}.png`;
}

export function ogImageUrl(path: string): string {
  return absoluteUrl(ogImagePath(path));
}
