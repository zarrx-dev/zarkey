import { defineCollection } from "astro:content";
import { docsLoader, i18nLoader } from "@astrojs/starlight/loaders";
import { docsSchema, i18nSchema } from "@astrojs/starlight/schema";
import { glob } from "astro/loaders";
import { z } from "astro/zod";

export const collections = {
  // Docs: Markdown or MDX in src/content/docs, rendered by Starlight at /docs/...
  docs: defineCollection({ loader: docsLoader(), schema: docsSchema() }),
  // The few docs interface words that differ from Starlight's defaults (src/content/i18n/en.json).
  i18n: defineCollection({ loader: i18nLoader(), schema: i18nSchema() }),
  // Legal pages (privacy, terms): Markdown in src/content/legal, one file per page, rendered at /<file name>.
  legal: defineCollection({
    loader: glob({ pattern: "**/*.{md,mdx}", base: "./src/content/legal" }),
    schema: z.object({
      title: z.string(),
      updated: z.coerce.date(),
      description: z.string().optional(),
    }),
  }),
};
