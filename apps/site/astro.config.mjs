import sitemap from "@astrojs/sitemap";
import starlight from "@astrojs/starlight";
import { defineConfig } from "astro/config";
import { cloudflareHeaders } from "./scripts/cloudflare-headers.mjs";
import { markdownTables } from "./scripts/markdown-tables.mjs";
import {
  ANALYTICS_DOMAIN,
  ANALYTICS_HELPER_URL,
  ANALYTICS_HOST_URL,
  ANALYTICS_SCRIPT_URL,
  ANALYTICS_WEBSITE_ID,
} from "./src/lib/site.ts";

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
      // The contents list shows the h2 headings only.
      tableOfContents: { minHeadingLevel: 2, maxHeadingLevel: 2 },
      markdown: {
        // No anchor icons next to headings (the headings keep their ids).
        headingLinks: false,
        // The legal pages are not docs, but they use the same note and caution blocks.
        processedDirs: ["./src/content/legal"],
      },
      expressiveCode: {
        themes: ["night-owl"],
        useDarkModeMediaQuery: false,
        useStarlightDarkModeSwitch: false,
        useStarlightUiThemeColors: false,
        styleOverrides: {
          borderRadius: "20px",
          borderColor: "#2b5a62",
          codeBackground: "#0a1d20",
          codeForeground: "#e3f0ef",
          codeFontFamily:
            'ui-monospace, "SFMono-Regular", Menlo, Consolas, monospace',
          codeFontSize: "0.97rem",
          codePaddingBlock: "1.1rem",
          codePaddingInline: "1.25rem",
          frames: {
            shadowColor: "transparent",
            frameBoxShadowCssValue: "none",
            editorTabBarBackground: "#0a1d20",
            editorTabBarBorderBottomColor: "#2b5a62",
            editorActiveTabBackground: "#0a1d20",
            editorActiveTabForeground: "#8fd6c4",
            editorActiveTabBorderColor: "transparent",
            editorActiveTabIndicatorTopColor: "transparent",
            editorActiveTabIndicatorBottomColor: "transparent",
            editorTabBorderRadius: "0",
            terminalBackground: "#0a1d20",
            terminalTitlebarBackground: "#0a1d20",
            terminalTitlebarBorderBottomColor: "#2b5a62",
            terminalTitlebarForeground: "#8fd6c4",
            terminalTitlebarDotsForeground: "#8fd6c4",
            inlineButtonForeground: "#8fd6c4",
            inlineButtonBackground: "#8fd6c4",
          },
        },
      },
      components: {
        ContentPanel: "./src/starlight/ContentPanel.astro",
        Footer: "./src/starlight/Footer.astro",
        Header: "./src/starlight/Header.astro",
        PageFrame: "./src/starlight/PageFrame.astro",
        PageSidebar: "./src/starlight/PageSidebar.astro",
        PageTitle: "./src/starlight/PageTitle.astro",
        Sidebar: "./src/starlight/Sidebar.astro",
        ThemeProvider: "./src/starlight/ThemeProvider.astro",
        ThemeSelect: "./src/starlight/ThemeSelect.astro",
        TwoColumnContent: "./src/starlight/TwoColumnContent.astro",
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
        // Cookie-free analytics: the helper first, then the tracker.
        { tag: "script", attrs: { defer: true, src: ANALYTICS_HELPER_URL } },
        {
          tag: "script",
          attrs: {
            defer: true,
            src: ANALYTICS_SCRIPT_URL,
            "data-website-id": ANALYTICS_WEBSITE_ID,
            "data-host-url": ANALYTICS_HOST_URL,
            "data-domains": ANALYTICS_DOMAIN,
            "data-before-send": "zkScrub",
          },
        },
      ],
      sidebar: [
        {
          label: "Start here",
          items: [
            "docs/start/get-started",
            "docs/start/import",
            "docs/start/pair-a-browser",
            "docs/start/save-logins",
            "docs/start/autofill-on-android",
            "docs/start/organize",
          ],
        },
        {
          label: "Self-host",
          items: [
            "docs/self-host/run-the-relay",
            "docs/self-host/build-your-own-app",
          ],
        },
        {
          label: "Reference",
          items: [
            "docs/reference/security-model",
            "docs/reference/troubleshooting",
          ],
        },
      ],
    }),
    markdownTables(),
    sitemap(),
    cloudflareHeaders(),
  ],
});
