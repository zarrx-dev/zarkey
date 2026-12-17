import { defineRouteMiddleware } from "@astrojs/starlight/route-data";
import { ogImagePath } from "../lib/pages";
import {
  absoluteUrl,
  GITHUB_URL,
  SITE_NAME,
  SITE_URL,
  SUPPORT_EMAIL,
} from "../lib/site";

/** Adds the share image and the JSON-LD nodes to every docs page, as the other pages get them from BaseLayout. */
export const onRequest = defineRouteMiddleware((context) => {
  const route = context.locals.starlightRoute;
  const path = `/${route.id}`.replace(/\/index$/, "") || "/";
  const image = absoluteUrl(ogImagePath(path));
  const alt = `${SITE_NAME}: ${route.entry.data.title}`;
  const meta = (attrs: Record<string, string>) => ({
    tag: "meta" as const,
    attrs,
  });
  const graph = {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "Organization",
        "@id": `${SITE_URL}/#organization`,
        name: SITE_NAME,
        url: SITE_URL,
        logo: absoluteUrl("/icon-512.png"),
        email: SUPPORT_EMAIL,
        sameAs: [GITHUB_URL],
      },
      {
        "@type": "WebSite",
        "@id": `${SITE_URL}/#website`,
        name: SITE_NAME,
        url: SITE_URL,
        inLanguage: "en",
        publisher: { "@id": `${SITE_URL}/#organization` },
      },
    ],
  };
  route.head.push(
    meta({ property: "og:image", content: image }),
    meta({ property: "og:image:type", content: "image/png" }),
    meta({ property: "og:image:width", content: "1200" }),
    meta({ property: "og:image:height", content: "630" }),
    meta({ property: "og:image:alt", content: alt }),
    meta({ name: "twitter:image", content: image }),
    meta({ name: "twitter:image:alt", content: alt }),
    {
      tag: "script",
      attrs: { type: "application/ld+json" },
      content: JSON.stringify(graph).replaceAll("<", "\\u003c"),
    },
  );
});
