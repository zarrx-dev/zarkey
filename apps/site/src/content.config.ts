import { defineCollection } from "astro:content";
import { docsLoader } from "@astrojs/starlight/loaders";
import { docsSchema } from "@astrojs/starlight/schema";
import { glob } from "astro/loaders";
import { z } from "astro/zod";

export const collections = {
  // Docs: Markdown or MDX in src/content/docs, rendered by Starlight at /docs/...
  docs: defineCollection({ loader: docsLoader(), schema: docsSchema() }),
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
