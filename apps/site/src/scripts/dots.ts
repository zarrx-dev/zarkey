/**
 * The dot engine: fields and plates made of packed round dots.
 *
 * - Deterministic: the same seed, size and text always give the same dots.
 * - No layout shift: a field fills its positioned parent and a plate keeps a square box; the canvas only
 *   paints into space the page already reserved.
 * - Built off the critical path: packing runs in short slices that hand the main thread back between them,
 *   and a plate only starts when it is near the screen.
 * - Draws only while visible and needed: a field repaints on resize, on `invalidate()` or while its
 *   `onTick` hook asks for more frames, and never while off screen. Reduced motion turns all motion off.
 * - Redraws for new sizes and new text: a resize or a change of `data-text` rebuilds the dots.
 *
 * Markup (see DotField.astro and DotPlate.astro):
 *   [data-dot-field]  data-seed data-density data-text data-text-area data-text-fill data-clear
 *                     data-band data-fade="bottom" data-motion
 *   [data-dot-plate]  data-kind="text|noise|plain" data-text data-seed data-density
 *   [data-dot-scope]  nearest ancestor of a field that holds its clear areas ([data-dot-clear])
 */

const TAU = Math.PI * 2;
const FONT = '"Schibsted Grotesk", system-ui, sans-serif';
const FIELD_STEPS = [22, 15, 10, 6.6, 4.3, 2.8];
const FIELD_MULT = [2.4, 3, 4, 5, 6, 7];
const PLATE_STEPS = [8, 5.6, 3.8, 2.7, 1.9];
const PLATE_MULT = [2.5, 3.5, 5, 7, 10];
const PLATE_SIZE = 400;
const SLICE_MS = 10;

const DEFAULT_FIELD_COLOURS = [
  "#0A1D20",
  "#0F2A2E",
  "#17454B",
  "#1E5459",
  "#255F63",
  "#143A3F",
  "#2D6B6E",
  "#0D3236",
];
const DEFAULT_HIGHLIGHT_COLOURS = ["#8FD6C4", "#3DB873", "#F5F7F7"];

const reduceMotionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
const finePointerQuery = window.matchMedia(
  "(hover: hover) and (pointer: fine)",
);

export const prefersReducedMotion = (): boolean => reduceMotionQuery.matches;

export interface Area {
  x: number;
  y: number;
  w: number;
  h: number;
  cx: number;
  cy: number;
}

export interface DotData {
  n: number;
  X: Float32Array;
  Y: Float32Array;
  R: Float32Array;
  /** Offset from the home position, for motion. */
  ox: Float32Array;
  oy: Float32Array;
  /** Size multiplier per dot, for motion. */
  scl: Float32Array;
  /** Palette index drawn now. */
  col: Uint8Array;
  /** Palette indexes for each look: text shows, plain field, true noise, scatter. */
  base: Uint8Array;
  field: Uint8Array;
  noise: Uint8Array;
  scatter: Uint8Array;
  inText: Uint8Array;
  textIdx: number[];
  palette: string[];
  /** Number of teal field colours at the start of the palette; the highlight colours follow. */
  nt: number;
  area: Area;
  /** Dot size scale for the width of the field. */
  sc: number;
  w: number;
  h: number;
  ground: string;
}

/* ---------- small helpers ---------- */

function rng(seed: number): () => number {
  let a = seed;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function smoothNoise(x: number, y: number): number {
  return (
    (Math.sin(x * 0.9 + Math.sin(y * 0.7) * 1.3) +
      Math.sin(y * 1.1 + x * 0.4 + 1.7) +
      Math.sin((x + y) * 0.6 + Math.sin(x * 0.5) * 2)) /
      6 +
    0.5
  );
}

function clamp(v: number, a: number, b: number): number {
  return Math.min(b, Math.max(a, v));
}

function yieldToMain(): Promise<void> {
  const scheduler = (
    globalThis as { scheduler?: { yield?: () => Promise<void> } }
  ).scheduler;
  if (scheduler?.yield) return scheduler.yield();
  return new Promise((resolve) => setTimeout(resolve, 0));
}

/** Hands the main thread back when the current slice has run long enough. */
class Slicer {
  private start = performance.now();
  async tick(): Promise<void> {
    if (performance.now() - this.start > SLICE_MS) {
      await yieldToMain();
      this.start = performance.now();
    }
  }
}

async function fontReady(weights: readonly number[]): Promise<void> {
  await Promise.all(
    weights.map((w) =>
      document.fonts.load(`${w} 100px "Schibsted Grotesk"`).catch(() => []),
    ),
  );
  await document.fonts.ready;
}

interface Palette {
  list: string[];
  nt: number;
  ground: string;
}

function readColour(
  style: CSSStyleDeclaration,
  name: string,
  fallback: string,
): string {
  const v = style.getPropertyValue(name).trim();
  return /^#[0-9a-f]{6}$/i.test(v) ? v : fallback;
}

function readPalette(el: Element): Palette {
  const style = getComputedStyle(el);
  const field = DEFAULT_FIELD_COLOURS.map((d, i) =>
    readColour(style, `--zk-dot-f${i + 1}`, d),
  );
  const high = DEFAULT_HIGHLIGHT_COLOURS.map((d, i) =>
    readColour(style, `--zk-dot-h${i + 1}`, d),
  );
  return {
    list: field.concat(high),
    nt: field.length,
    ground: readColour(style, "--zk-dot-ground", "#17454B"),
  };
}

interface PackOptions {
  w: number;
  h: number;
  steps: number[];
  mult: number[];
  gap: number;
  seed: number;
  ok: (x: number, y: number, r: number) => boolean;
  stale?: () => boolean;
}

interface Packed {
  X: Float32Array;
  Y: Float32Array;
  R: Float32Array;
}

/** Packs circles of several sizes, largest first, with a hash grid for neighbour checks. Returns null when stale. */
async function pack(o: PackOptions): Promise<Packed | null> {
  const rnd = rng(o.seed);
  const X: number[] = [];
  const Y: number[] = [];
  const R: number[] = [];
  const cell = 14;
  const gw = Math.ceil(o.w / cell) + 3;
  const grid = new Map<number, number[]>();
  const slicer = new Slicer();
  let maxR = 0;
  for (let si = 0; si < o.steps.length; si++) {
    const S = o.steps[si] as number;
    const attempts = Math.ceil(
      ((o.w * o.h) / (Math.PI * S * S)) * (o.mult[si] as number),
    );
    for (let k = 0; k < attempts; k++) {
      if ((k & 1023) === 0) {
        await slicer.tick();
        if (o.stale?.()) return null;
      }
      const x = rnd() * (o.w + 4) - 2;
      const y = rnd() * (o.h + 4) - 2;
      const r = S * (0.95 + rnd() * 0.1);
      if (!o.ok(x, y, r)) continue;
      const cr = Math.ceil((r + maxR + o.gap) / cell);
      const cx = Math.floor((x + 2) / cell);
      const cy = Math.floor((y + 2) / cell);
      let blocked = false;
      for (let j = Math.max(0, cy - cr); j <= cy + cr && !blocked; j++) {
        for (let i = Math.max(0, cx - cr); i <= cx + cr; i++) {
          const list = grid.get(j * gw + i);
          if (!list) continue;
          for (const m of list) {
            const dx = (X[m] as number) - x;
            const dy = (Y[m] as number) - y;
            const rr = r + (R[m] as number) + o.gap;
            if (dx * dx + dy * dy < rr * rr) {
              blocked = true;
              break;
            }
          }
          if (blocked) break;
        }
      }
      if (blocked) continue;
      const id = X.length;
      X.push(x);
      Y.push(y);
      R.push(r);
      if (r > maxR) maxR = r;
      const key = cy * gw + cx;
      const bucket = grid.get(key);
      if (bucket) bucket.push(id);
      else grid.set(key, [id]);
    }
  }
  return {
    X: Float32Array.from(X),
    Y: Float32Array.from(Y),
    R: Float32Array.from(R),
  };
}

interface Mask {
  d: Uint8ClampedArray;
  w: number;
  h: number;
}

/** The text as a bitmap the size of the area, set in the heaviest weight and fitted to the area. */
function maskFor(text: string, w: number, h: number, fill: number): Mask {
  const c = document.createElement("canvas");
  c.width = Math.max(2, Math.round(w));
  c.height = Math.max(2, Math.round(h));
  const g = c.getContext("2d");
  if (!g) return { d: new Uint8ClampedArray(4), w: 1, h: 1 };
  let fs = 200;
  g.font = `900 ${fs}px ${FONT}`;
  let m = g.measureText(text);
  let asc = m.actualBoundingBoxAscent;
  fs *= (h * fill) / asc;
  g.font = `900 ${fs}px ${FONT}`;
  g.letterSpacing = `${fs * 0.05}px`;
  m = g.measureText(text);
  asc = m.actualBoundingBoxAscent;
  const sx = Math.min(0.88, (w * 0.97) / m.width);
  g.save();
  g.translate(w / 2, h / 2 + asc / 2);
  g.scale(sx, 1);
  g.fillStyle = "#000";
  g.strokeStyle = "#000";
  g.lineJoin = "round";
  g.lineWidth = fs * 0.03;
  g.textAlign = "center";
  g.strokeText(text, 0, 0);
  g.fillText(text, 0, 0);
  g.restore();
  return {
    d: g.getImageData(0, 0, c.width, c.height).data,
    w: c.width,
    h: c.height,
  };
}

/** How much of a dot sits inside the text, sampled at seven points. */
function cover(mask: Mask, px: number, py: number, r: number): number {
  let hit = 0;
  for (let s = 0; s < 7; s++) {
    const a = (s * TAU) / 6;
    const rr = s === 6 ? 0 : r * 0.65;
    const x = Math.round(px + Math.cos(a) * rr);
    const y = Math.round(py + Math.sin(a) * rr);
    if (
      x >= 0 &&
      y >= 0 &&
      x < mask.w &&
      y < mask.h &&
      (mask.d[(y * mask.w + x) * 4 + 3] as number) > 128
    )
      hit++;
  }
  return hit / 7;
}

interface Picks {
  base: number;
  field: number;
  noise: number;
  plain: number;
}

/** Colour picks for one dot: text dots light, others teal; the field, true noise and plain looks. */
function picks(
  rnd: () => number,
  x: number,
  y: number,
  inText: boolean,
  nt: number,
): Picks {
  const ni = smoothNoise(x / 110, y / 110);
  const field = Math.floor(clamp(ni * 0.75 + rnd() * 0.45, 0, 0.999) * nt);
  const w = rnd();
  const warm = nt + (w < 0.42 ? 0 : w < 0.78 ? 1 : 2);
  const nw = rnd();
  const noise = nw < 0.42 ? nt + Math.floor(rnd() * 3) : Math.floor(rnd() * nt);
  const pw = rnd();
  const plain = pw < 0.07 ? nt + (pw < 0.035 ? 0 : 1) : field;
  return { base: inText ? warm : field, field, noise, plain };
}

/* ---------- field ---------- */

export type TickHook = (now: number, data: DotData) => boolean;
export type DrawHook = (ctx: CanvasRenderingContext2D, data: DotData) => void;

const fields = new WeakMap<HTMLElement, DotField>();

/** A packed field of round dots on a canvas that fills its positioned parent. */
export class DotField {
  static of(el: HTMLElement): DotField | undefined {
    return fields.get(el);
  }

  readonly el: HTMLElement;
  readonly canvas: HTMLCanvasElement;
  readonly ready: Promise<DotData>;
  dots: DotData | null = null;
  onTick: TickHook | null = null;
  onDraw: DrawHook | null = null;

  private readonly ctx: CanvasRenderingContext2D;
  private readonly scope: HTMLElement;
  private resolveReady: ((d: DotData) => void) | null = null;
  private visible = true;
  private dirty = false;
  private raf = 0;
  private dpr = 1;
  private buildId = 0;
  private resizeTimer = 0;
  private lastW = 0;
  private lastH = 0;
  private pointer = { x: 0, y: 0, on: false };

  constructor(el: HTMLElement) {
    this.el = el;
    fields.set(el, this);
    this.canvas = document.createElement("canvas");
    this.canvas.setAttribute("aria-hidden", "true");
    el.appendChild(this.canvas);
    const ctx = this.canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas 2D is not available");
    this.ctx = ctx;
    this.ready = new Promise((resolve) => {
      this.resolveReady = resolve;
    });
    this.scope =
      el.closest<HTMLElement>("[data-dot-scope]") ?? el.parentElement ?? el;

    const resize = new ResizeObserver(() => {
      const r = el.getBoundingClientRect();
      if (
        Math.abs(r.width - this.lastW) < 1 &&
        Math.abs(r.height - this.lastH) < 1
      )
        return;
      this.lastW = r.width;
      this.lastH = r.height;
      this.scheduleBuild();
    });
    const watch = new IntersectionObserver((entries) => {
      const last = entries[entries.length - 1];
      if (!last) return;
      this.visible = last.isIntersecting;
      if (this.visible && this.dirty) this.invalidate();
    });
    // A change of text rebuilds the dots.
    new MutationObserver(() => this.scheduleBuild()).observe(el, {
      attributes: true,
      attributeFilter: ["data-text"],
    });

    if (el.hasAttribute("data-motion")) {
      this.scope.addEventListener("pointermove", (e) => {
        if (e.pointerType !== "mouse") return;
        const r = el.getBoundingClientRect();
        this.pointer = {
          x: e.clientX - r.left,
          y: e.clientY - r.top,
          on: true,
        };
        this.invalidate();
      });
      this.scope.addEventListener("pointerleave", () => {
        this.pointer.on = false;
        this.invalidate();
      });
    }

    const weights = el.getAttribute("data-text") ? [900] : [];
    void fontReady(weights).then(() => {
      void this.build();
      resize.observe(el);
      const area = this.areaElement();
      if (area) resize.observe(area);
      watch.observe(el);
    });
  }

  /** Sets new hidden text and rebuilds. */
  setText(text: string): void {
    this.el.setAttribute("data-text", text);
  }

  private areaElement(): HTMLElement | null {
    const sel = this.el.getAttribute("data-text-area");
    return sel ? this.scope.querySelector<HTMLElement>(sel) : null;
  }

  private scheduleBuild(): void {
    window.clearTimeout(this.resizeTimer);
    this.resizeTimer = window.setTimeout(() => void this.build(), 120);
  }

  private get motionOn(): boolean {
    return (
      this.el.hasAttribute("data-motion") &&
      finePointerQuery.matches &&
      !prefersReducedMotion()
    );
  }

  private async build(): Promise<void> {
    const id = ++this.buildId;
    const stale = (): boolean => id !== this.buildId;
    const el = this.el;
    const r = el.getBoundingClientRect();
    const W = Math.round(r.width);
    const H = Math.round(r.height);
    if (W < 60 || H < 30) return;
    this.lastW = r.width;
    this.lastH = r.height;
    const band = el.hasAttribute("data-band");
    const pal = readPalette(el);
    const nt = pal.nt;
    const text = el.getAttribute("data-text") ?? "";
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const sc =
      (W < 700 ? 0.62 : W < 1100 ? 0.82 : 1) *
      parseFloat(el.getAttribute("data-density") ?? "1");
    const left = r.left;
    const top = r.top;

    let ar: Area = { x: 0, y: 0, w: W, h: H, cx: W / 2, cy: H / 2 };
    const ael = this.areaElement();
    if (ael) {
      const b = ael.getBoundingClientRect();
      ar = {
        x: b.left - left,
        y: b.top - top,
        w: b.width,
        h: b.height,
        cx: b.left - left + b.width / 2,
        cy: b.top - top + b.height / 2,
      };
    }

    // Clear areas: dots thin out around them so text and controls stay readable.
    const clearSel = el.getAttribute("data-clear") ?? "[data-dot-clear]";
    const zones = [...this.scope.querySelectorAll<HTMLElement>(clearSel)]
      .filter((n) => !n.closest("[hidden]") && n.getClientRects().length > 0)
      .map((n) => {
        const b = n.getBoundingClientRect();
        return {
          cx: b.left - left + b.width / 2,
          cy: b.top - top + b.height / 2,
          hw: b.width / 2,
          hh: b.height / 2,
        };
      });
    if (band || el.getAttribute("data-fade") === "bottom") {
      const fh = H * 0.6;
      zones.push({ cx: W / 2, cy: H - 8 * sc + fh, hw: W, hh: fh });
    }

    const pad = 30 * sc;
    const rad = 42 * sc;
    const gs = 6;
    const gw = Math.ceil(W / gs) + 1;
    const gh = Math.ceil(H / gs) + 1;
    const dg = new Float32Array(gw * gh);
    const kk = 34 * sc;
    const slicer = new Slicer();
    for (let j = 0; j < gh; j++) {
      if ((j & 7) === 0) {
        await slicer.tick();
        if (stale()) return;
      }
      for (let i = 0; i < gw; i++) {
        const px = i * gs;
        const py = j * gs;
        let acc = 0;
        for (const Z of zones) {
          const qx = Math.abs(px - Z.cx) - (Z.hw + pad - rad);
          const qy = Math.abs(py - Z.cy) - (Z.hh + pad - rad);
          const dd =
            Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) +
            Math.min(Math.max(qx, qy), 0) -
            rad;
          acc += Math.exp(-Math.max(dd, -200) / kk);
        }
        dg[j * gw + i] =
          (zones.length ? -kk * Math.log(acc + 1e-30) : 9999) +
          34 * sc * (smoothNoise(px / 140, py / 140) - 0.5) +
          12 * sc * (smoothNoise(px / 41 + 3, py / 41) - 0.5);
      }
    }
    const dist = (x: number, y: number): number =>
      dg[
        clamp(Math.round(y / gs), 0, gh - 1) * gw +
          clamp(Math.round(x / gs), 0, gw - 1)
      ] as number;

    const cap = band ? 12 : 22;
    const P = await pack({
      w: W,
      h: H,
      steps: FIELD_STEPS.map((s) => Math.min(s, cap) * sc),
      mult: FIELD_MULT,
      gap: 2 * sc,
      seed: parseInt(el.getAttribute("data-seed") ?? "54", 10),
      ok: (x, y, rr) => {
        const d = dist(x, y);
        return d >= rr + 2.5 * sc && rr <= 2.4 * sc + 0.17 * (d - 2 * sc);
      },
      stale,
    });
    if (!P || stale()) return;

    const N = P.X.length;
    const D: DotData = {
      n: N,
      X: P.X,
      Y: P.Y,
      R: P.R,
      ox: new Float32Array(N),
      oy: new Float32Array(N),
      scl: new Float32Array(N).fill(1),
      col: new Uint8Array(N),
      base: new Uint8Array(N),
      field: new Uint8Array(N),
      noise: new Uint8Array(N),
      scatter: new Uint8Array(N),
      inText: new Uint8Array(N),
      textIdx: [],
      palette: pal.list,
      nt,
      area: ar,
      sc,
      w: W,
      h: H,
      ground: pal.ground,
    };
    const mask = text
      ? maskFor(
          text,
          ar.w,
          ar.h,
          parseFloat(el.getAttribute("data-text-fill") ?? ".94"),
        )
      : null;
    const rnd = rng(7);
    for (let i = 0; i < N; i++) {
      const inside = mask
        ? cover(
            mask,
            (D.X[i] as number) - ar.x,
            (D.Y[i] as number) - ar.y,
            D.R[i] as number,
          ) >= 0.5
        : false;
      const p = picks(rnd, D.X[i] as number, D.Y[i] as number, inside, nt);
      D.inText[i] = inside ? 1 : 0;
      if (inside) D.textIdx.push(i);
      D.base[i] = p.base;
      D.field[i] = p.field;
      D.noise[i] = p.noise;
      D.col[i] = p.base;
      D.scatter[i] =
        rnd() < 0.42 ? nt + Math.floor(rnd() * 3) : Math.floor(rnd() * nt);
    }

    this.canvas.width = Math.round(W * dpr);
    this.canvas.height = Math.round(H * dpr);
    this.dpr = dpr;
    this.dots = D;
    this.paint();
    el.classList.add("is-drawn");
    el.dispatchEvent(
      new CustomEvent<DotData>("dot-ready", { bubbles: true, detail: D }),
    );
    if (this.resolveReady) {
      this.resolveReady(D);
      this.resolveReady = null;
    }
  }

  private paint(): void {
    const D = this.dots;
    if (!D) return;
    const ctx = this.ctx;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.fillStyle = D.ground;
    ctx.fillRect(0, 0, D.w, D.h);
    for (let c = 0; c < D.palette.length; c++) {
      ctx.beginPath();
      for (let i = 0; i < D.n; i++) {
        if (D.col[i] !== c) continue;
        const r = (D.R[i] as number) * (D.scl[i] as number);
        const x = (D.X[i] as number) + (D.ox[i] as number);
        const y = (D.Y[i] as number) + (D.oy[i] as number);
        ctx.moveTo(x + r, y);
        ctx.arc(x, y, r, 0, TAU);
      }
      ctx.fillStyle = D.palette[c] as string;
      ctx.fill();
    }
    this.onDraw?.(ctx, D);
    this.dirty = false;
  }

  /** Asks for a repaint. Does nothing while off screen; the repaint happens when it scrolls back. */
  invalidate(): void {
    if (!this.dots) return;
    if (!this.visible) {
      this.dirty = true;
      return;
    }
    if (this.raf) return;
    const frame = (now: number): void => {
      this.raf = 0;
      const D = this.dots;
      if (!D) return;
      let need = this.onTick ? this.onTick(now, D) : false;
      if (this.motionOn && this.stepPointerMotion(D)) need = true;
      this.paint();
      if (need && this.visible) this.raf = requestAnimationFrame(frame);
    };
    this.raf = requestAnimationFrame(frame);
  }

  /** Dots near the mouse pointer drift away. Returns true while anything is still moving. */
  private stepPointerMotion(D: DotData): boolean {
    const RAD = 130 * D.sc;
    const K = 15 * D.sc;
    const ptr = this.pointer;
    let moving = false;
    for (let i = 0; i < D.n; i++) {
      let tx = 0;
      let ty = 0;
      if (ptr.on) {
        const dx = (D.X[i] as number) - ptr.x;
        const dy = (D.Y[i] as number) - ptr.y;
        const d2 = dx * dx + dy * dy;
        if (d2 < RAD * RAD && d2 > 0.01) {
          const d = Math.sqrt(d2);
          const f = (1 - d / RAD) ** 2 * K;
          tx = (dx / d) * f;
          ty = (dy / d) * f;
        }
      }
      const ax = tx - (D.ox[i] as number);
      const ay = ty - (D.oy[i] as number);
      if (ax > 0.02 || ax < -0.02 || ay > 0.02 || ay < -0.02) {
        D.ox[i] = (D.ox[i] as number) + ax * 0.14;
        D.oy[i] = (D.oy[i] as number) + ay * 0.14;
        moving = true;
      } else if (D.ox[i] !== tx || D.oy[i] !== ty) {
        D.ox[i] = tx;
        D.oy[i] = ty;
      }
    }
    return moving;
  }
}

/* ---------- plate ---------- */

type PlateKind = "text" | "noise" | "plain";

interface PlateDots {
  P: Packed;
  looks: Record<PlateKind, Uint8Array>;
}

const plateCache = new Map<string, Promise<PlateDots>>();

async function buildPlate(
  text: string,
  seed: number,
  density: number,
  nt: number,
): Promise<PlateDots> {
  const D = PLATE_SIZE;
  const P = await pack({
    w: D,
    h: D,
    steps: PLATE_STEPS.map((s) => s * density),
    mult: PLATE_MULT,
    gap: 1.2,
    seed,
    ok: (x, y, r) => Math.hypot(x - D / 2, y - D / 2) + r <= D / 2 - 1,
  });
  if (!P) throw new Error("plate packing was stopped");
  const mask = maskFor(text, D, D, 0.62);
  const n = P.X.length;
  const looks: Record<PlateKind, Uint8Array> = {
    text: new Uint8Array(n),
    noise: new Uint8Array(n),
    plain: new Uint8Array(n),
  };
  const rnd = rng(5);
  for (let i = 0; i < n; i++) {
    const x = P.X[i] as number;
    const y = P.Y[i] as number;
    const p = picks(
      rnd,
      x * 1.6,
      y * 1.6,
      cover(mask, x, y, P.R[i] as number) >= 0.5,
      nt,
    );
    looks.text[i] = p.base;
    looks.noise[i] = p.noise;
    looks.plain[i] = p.plain;
  }
  return { P, looks };
}

/** One round plate: a small field of dots, drawn when it comes near the screen. */
export class DotPlate {
  private readonly el: HTMLElement;
  private readonly canvas: HTMLCanvasElement;
  private lastW = 0;
  private timer = 0;
  private started = false;
  private near = false;
  private stale = false;

  constructor(el: HTMLElement) {
    this.el = el;
    this.canvas = document.createElement("canvas");
    this.canvas.setAttribute("aria-hidden", "true");
    el.appendChild(this.canvas);
    new IntersectionObserver(
      (entries) => {
        const last = entries[entries.length - 1];
        if (!last) return;
        this.near = last.isIntersecting;
        if (this.near && (!this.started || this.stale)) void this.start();
      },
      { rootMargin: "300px" },
    ).observe(el);
    new ResizeObserver(() => {
      const w = el.getBoundingClientRect().width;
      if (Math.abs(w - this.lastW) < 1) return;
      this.lastW = w;
      this.stale = true;
      if (!this.near || !this.started) return;
      window.clearTimeout(this.timer);
      this.timer = window.setTimeout(() => void this.start(), 60);
    }).observe(el);
    new MutationObserver(() => {
      this.stale = true;
      if (this.near && this.started) void this.start();
    }).observe(el, {
      attributes: true,
      attributeFilter: ["data-text", "data-kind"],
    });
  }

  private async start(): Promise<void> {
    this.started = true;
    this.stale = false;
    const el = this.el;
    const kind = (el.getAttribute("data-kind") ??
      (el.hasAttribute("data-text") ? "text" : "plain")) as PlateKind;
    const text = el.getAttribute("data-text") ?? "54";
    const seed = parseInt(el.getAttribute("data-seed") ?? "12", 10);
    const density = parseFloat(el.getAttribute("data-density") ?? "1");
    if (kind === "text") await fontReady([900]);
    const size = Math.round(el.getBoundingClientRect().width);
    if (size < 10) return;
    this.lastW = size;
    const pal = readPalette(el);
    const key = `${seed}|${density}|${text}|${pal.list.join("")}`;
    let pending = plateCache.get(key);
    if (!pending) {
      pending = buildPlate(text, seed, density, pal.nt);
      plateCache.set(key, pending);
    }
    const dots = await pending;
    if (this.stale) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const cv = this.canvas;
    cv.width = Math.round(size * dpr);
    cv.height = Math.round(size * dpr);
    const g = cv.getContext("2d");
    if (!g) return;
    const k = (size / PLATE_SIZE) * dpr;
    const look = dots.looks[kind] ?? dots.looks.plain;
    g.setTransform(k, 0, 0, k, 0, 0);
    g.clearRect(0, 0, PLATE_SIZE, PLATE_SIZE);
    g.beginPath();
    g.arc(PLATE_SIZE / 2, PLATE_SIZE / 2, PLATE_SIZE / 2, 0, TAU);
    g.fillStyle = pal.ground;
    g.fill();
    for (let c = 0; c < pal.list.length; c++) {
      g.beginPath();
      for (let j = 0; j < dots.P.X.length; j++) {
        if (look[j] !== c) continue;
        const r = dots.P.R[j] as number;
        const x = dots.P.X[j] as number;
        g.moveTo(x + r, dots.P.Y[j] as number);
        g.arc(x, dots.P.Y[j] as number, r, 0, TAU);
      }
      g.fillStyle = pal.list[c] as string;
      g.fill();
    }
    el.classList.add("is-drawn");
  }
}

/** Finds every field and plate in the page and starts it. Safe to call more than once. */
export function initDots(): void {
  for (const el of document.querySelectorAll<HTMLElement>("[data-dot-field]")) {
    if (!DotField.of(el)) new DotField(el);
  }
  for (const el of document.querySelectorAll<HTMLElement>("[data-dot-plate]")) {
    if (!el.querySelector("canvas")) new DotPlate(el);
  }
}
