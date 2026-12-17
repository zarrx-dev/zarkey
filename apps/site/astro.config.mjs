import sitemap from "@astrojs/sitemap";
import starlight from "@astrojs/starlight";
import { defineConfig } from "astro/config";
import { cloudflareHeaders } from "./scripts/cloudflare-headers.mjs";

const GITHUB_URL = "https://github.com/zarrx-dev/zarkey";

export default defineConfig({
  site: "https://zarkey.zarrx.com",
  output: "static",
  trailingSlash: "never",
  build: {
    format: "directory",
    // Every script and style is its own file, so the Content-Security-Policy needs no inline exceptions.
    inlineStylesheets: "never",
  },
  vite: {
    build: { assetsInlineLimit: 0 },
  },
  integrations: [
    starlight({
      title: "Zarkey",
      description:
        "Set up Zarkey, pair a browser, run your own relay and read how your logins are protected.",
      favicon: "/icon.svg",
      social: [{ icon: "github", label: "GitHub", href: GITHUB_URL }],
      editLink: { baseUrl: `${GITHUB_URL}/edit/main/apps/site/` },
      customCss: [
        "./src/styles/tokens.css",
        "./src/styles/components.css",
        "./src/styles/docs.css",
      ],
      disable404Route: true,
      routeMiddleware: "./src/starlight/route.ts",
      components: {
        Header: "./src/starlight/Header.astro",
        PageFrame: "./src/starlight/PageFrame.astro",
        ThemeProvider: "./src/starlight/ThemeProvider.astro",
        ThemeSelect: "./src/starlight/ThemeSelect.astro",
      },
      head: [
        {
          tag: "link",
          attrs: { rel: "icon", href: "/favicon.ico", sizes: "32x32" },
        },
        {
          tag: "link",
          attrs: { rel: "apple-touch-icon", href: "/apple-touch-icon.png" },
        },
        { tag: "link", attrs: { rel: "manifest", href: "/site.webmanifest" } },
        { tag: "meta", attrs: { name: "theme-color", content: "#0f2a2e" } },
      ],
      sidebar: [
        {
          label: "Start here",
          items: [{ autogenerate: { directory: "docs/start" } }],
        },
        {
          label: "Self-host",
          items: [{ autogenerate: { directory: "docs/self-host" } }],
        },
        {
          label: "Reference",
          items: [{ autogenerate: { directory: "docs/reference" } }],
        },
      ],
    }),
    sitemap(),
    cloudflareHeaders(),
  ],
});
