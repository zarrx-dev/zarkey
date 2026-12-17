# Zarkey site

The website at https://zarkey.zarrx.com: Astro with Starlight, fully static, hosted on Cloudflare Pages.

## Run

```sh
pnpm install
pnpm --filter @zarkey/site dev        # http://localhost:4321
pnpm --filter @zarkey/site check      # astro check (types)
pnpm --filter @zarkey/site test       # IndexNow script tests
pnpm --filter @zarkey/site build      # static site in apps/site/dist
pnpm --filter @zarkey/site preview    # serve the build
```

## Where things live

| What                                                       | Where                                                                                                         |
| ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| Home page                                                  | `src/pages/index.astro`, styles in `src/styles/home.css`                                                      |
| Privacy and terms                                          | `src/content/legal/*.md` (`title`, `updated`), one page per file at `/<file name>`                            |
| Docs                                                       | `src/content/docs/docs/**` (Markdown), rendered by Starlight at `/docs/...`                                   |
| Other pages (try, support, 404)                            | `src/pages/*.astro`                                                                                           |
| Shared parts                                               | `src/components/` (header, footer, dot field and plate, phone, band, button, callout, FAQ) and `src/layouts/` |
| Dot drawing and home page scripts                          | `src/scripts/`                                                                                                |
| Colours, fonts and shared styles                           | `src/styles/tokens.css`, `base.css`, `components.css`; docs theme in `docs.css`                               |
| Share images, favicons, manifest, `robots.txt`, `llms.txt` | built from `src/pages/og/`, `icon*.ts`, `robots.txt.ts`, `llms.txt.ts`                                        |
| Cloudflare Pages headers (caching, security, CSP)          | generated into `dist/_headers` by `scripts/cloudflare-headers.mjs`                                            |
| IndexNow                                                   | `scripts/indexnow.ts` (not connected to the deploy yet)                                                       |

New pages that are not Markdown must be listed in `src/lib/pages.ts` so they get a share image and an entry in `llms.txt`.

The favicons come from `apps/mobile/assets/icon-src/icon.svg`. The font is Schibsted Grotesk (SIL Open Font License, see `src/assets/fonts/OFL.txt`).

## Deploy

Cloudflare Pages is connected to this repository. It builds and deploys the site on every push to `main`. The CI workflow checks, tests and builds the site on pull requests.
