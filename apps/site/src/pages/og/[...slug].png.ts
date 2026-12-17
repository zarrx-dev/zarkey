import { readFile } from "node:fs/promises";
import path from "node:path";
import { Resvg } from "@resvg/resvg-js";
import type { APIRoute, GetStaticPaths } from "astro";
import satori from "satori";
import { iconPng } from "../../lib/icons";
import { getAllPages, ogImagePath, type PageMeta } from "../../lib/pages";

/** Share image, 1200 x 630. The key content sits in the centre square (x 285 to 915) that chat apps crop to. */
const WIDTH = 1200;
const HEIGHT = 630;
const NIGHT = "#0f2a2e";
const RAISED = "#17454b";
const GLOW = "#8fd6c4";
const CLOUD = "#f5f7f7";
const DOT_COLOURS = [
  "#0a1d20",
  "#0f2a2e",
  "#1e5459",
  "#255f63",
  "#143a3f",
  "#2d6b6e",
  GLOW,
  "#3db873",
];

function slugOf(page: PageMeta): string {
  return ogImagePath(page.path)
    .replace(/^\/og\//, "")
    .replace(/\.png$/, "");
}

export const getStaticPaths: GetStaticPaths = async () => {
  const pages = await getAllPages();
  return pages.map((page) => ({
    params: { slug: slugOf(page) },
    props: { page },
  }));
};

function rng(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type Node = { type: string; props: Record<string, unknown> };

function el(
  type: string,
  style: Record<string, unknown>,
  children?: unknown,
  extra: Record<string, unknown> = {},
): Node {
  return { type, props: { style, children, ...extra } };
}

/** Round dots on the two sides of the image, outside the centre square. Same page, same dots. */
function sideDots(seed: number): Node[] {
  const rnd = rng(seed);
  const dots: Node[] = [];
  const placed: { x: number; y: number; r: number }[] = [];
  for (let i = 0; i < 900 && dots.length < 150; i++) {
    const r = 6 + rnd() * rnd() * 46;
    const x = rnd() * WIDTH;
    const y = rnd() * HEIGHT;
    if (x + r > 270 && x - r < 930) continue;
    if (placed.some((p) => Math.hypot(p.x - x, p.y - y) < p.r + r + 3))
      continue;
    placed.push({ x, y, r });
    dots.push(
      el("div", {
        position: "absolute",
        left: x - r,
        top: y - r,
        width: r * 2,
        height: r * 2,
        borderRadius: r,
        background: DOT_COLOURS[Math.floor(rnd() * DOT_COLOURS.length)],
      }),
    );
  }
  return dots;
}

function seedOf(text: string): number {
  let h = 7;
  for (const ch of text) h = (Math.imul(h, 31) + ch.charCodeAt(0)) | 0;
  return h;
}

export const GET: APIRoute = async ({ props }) => {
  const page = props["page"] as PageMeta;
  const fontDir = path.resolve(process.cwd(), "src/assets/fonts");
  const [bold, medium, icon] = await Promise.all([
    readFile(path.join(fontDir, "schibsted-grotesk-800.ttf")),
    readFile(path.join(fontDir, "schibsted-grotesk-500.ttf")),
    iconPng(128),
  ]);
  const logo = `data:image/png;base64,${icon.toString("base64")}`;
  const headlineSize =
    page.headline.length > 40 ? 52 : page.headline.length > 20 ? 62 : 76;

  const tree = el(
    "div",
    {
      display: "flex",
      position: "relative",
      width: WIDTH,
      height: HEIGHT,
      background: RAISED,
      fontFamily: "Schibsted Grotesk",
    },
    [
      ...sideDots(seedOf(page.path)),
      el(
        "div",
        {
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          position: "absolute",
          left: 285,
          top: 0,
          width: 630,
          height: HEIGHT,
          paddingTop: 56,
          paddingBottom: 0,
          paddingLeft: 40,
          paddingRight: 40,
          boxSizing: "border-box",
          background: NIGHT,
        },
        [
          el("div", { display: "flex", alignItems: "center" }, [
            el("img", { width: 64, height: 64, borderRadius: 16 }, undefined, {
              src: logo,
              width: 64,
              height: 64,
            }),
            el(
              "div",
              { marginLeft: 18, fontSize: 40, fontWeight: 800, color: CLOUD },
              "Zarkey",
            ),
          ]),
          el(
            "div",
            {
              display: "flex",
              fontSize: headlineSize,
              fontWeight: 800,
              lineHeight: 1.05,
              color: CLOUD,
              letterSpacing: -1.5,
              lineClamp: 3,
            },
            page.headline,
          ),
          el(
            "div",
            { display: "flex", flexDirection: "column", paddingBottom: 56 },
            [
              el(
                "div",
                {
                  display: "flex",
                  alignSelf: "flex-start",
                  padding: "14px 30px",
                  borderRadius: 999,
                  background: GLOW,
                  color: NIGHT,
                  fontSize: 30,
                  fontWeight: 800,
                },
                page.cta,
              ),
              el(
                "div",
                { marginTop: 22, fontSize: 28, fontWeight: 500, color: GLOW },
                "zarkey.zarrx.com",
              ),
            ],
          ),
        ],
      ),
    ],
  );

  const svg = await satori(tree as unknown as Parameters<typeof satori>[0], {
    width: WIDTH,
    height: HEIGHT,
    fonts: [
      { name: "Schibsted Grotesk", data: medium, weight: 500, style: "normal" },
      { name: "Schibsted Grotesk", data: bold, weight: 800, style: "normal" },
    ],
  });
  const png = new Resvg(svg, { fitTo: { mode: "width", value: WIDTH } })
    .render()
    .asPng();
  return new Response(Uint8Array.from(png), {
    headers: { "Content-Type": "image/png" },
  });
};
