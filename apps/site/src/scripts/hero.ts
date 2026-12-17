/**
 * Home hero: the number 54 hidden in the dots, the "Seen by" switch (Browser, Relay, Phone) and the number match.
 * It drives the shared dot field: it recolours dots, adds a settling disc and moves a few dots by hand.
 */
import { type DotData, DotField, initDots, prefersReducedMotion } from "./dots";

type View = "browser" | "relay" | "phone";
type Mode = "idle" | "approved" | "denied";
type Rgb = [number, number, number];

interface Sprite {
  x: number;
  y: number;
  r: number;
  c: Rgb;
  tx: number;
  ty: number;
  tr: number;
  /** Start delay in ms. */
  d: number;
}

const TAU = Math.PI * 2;
const GREEN: Rgb = [61, 184, 115];
const NIGHT = "#0F2A2E";
const MESSAGES: Record<View, string> = {
  browser: "Browser view: the number 54 in the dots.",
  relay: "Relay view: only noise. The relay sees only this.",
  phone: "Phone view: the number 54 in the dots.",
};

function clamp(v: number, a: number, b: number): number {
  return Math.min(b, Math.max(a, v));
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function ease(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2;
}

function hexToRgb(h: string): Rgb {
  return [
    Number.parseInt(h.slice(1, 3), 16),
    Number.parseInt(h.slice(3, 5), 16),
    Number.parseInt(h.slice(5, 7), 16),
  ];
}

function need<T extends Element>(root: ParentNode, selector: string): T {
  const el = root.querySelector<T>(selector);
  if (!el) throw new Error(`Missing ${selector}`);
  return el;
}

export function initHero(): void {
  const hero = document.querySelector<HTMLElement>("[data-hero]");
  if (!hero) return;
  initDots();
  const fieldEl = need<HTMLElement>(hero, "[data-dot-field]");
  const found = DotField.of(fieldEl);
  if (!found) return;
  const field: DotField = found;
  const plateEl = need<HTMLElement>(hero, ".home-plate");
  const live = need<HTMLElement>(document, "#home-live");
  const segButtons = [
    ...hero.querySelectorAll<HTMLButtonElement>(".home-seg button"),
  ];
  const relayLine = need<HTMLElement>(hero, ".home-relay");
  const pick = need<HTMLElement>(hero, ".home-pick");
  const result = need<HTMLElement>(hero, ".home-result");
  const resultText = need<HTMLElement>(result, "p");
  const again = need<HTMLButtonElement>(result, ".home-again");
  const choices = [...hero.querySelectorAll<HTMLButtonElement>(".home-choice")];

  const state: { view: View; mode: Mode } = { view: "browser", mode: "idle" };
  let D: DotData | null = null;
  let tg = new Uint8Array(0);
  let st = new Float32Array(0);
  let palette: Rgb[] = [];
  let discRadius = 0;
  let active = false;
  let sprites: Sprite[] = [];
  let spriteStart = 0;
  let resetStart = 0;
  const disc = { a: 0, check: 0 };

  function targetFor(i: number, d: DotData): number {
    // Denied is the same true noise as the relay view: nothing of the 54 is left.
    if (state.view === "relay" || state.mode === "denied")
      return d.noise[i] as number;
    if (d.inText[i] && state.mode === "approved") return d.field[i] as number;
    return d.base[i] as number;
  }

  function bind(d: DotData): void {
    D = d;
    palette = d.palette.map(hexToRgb);
    tg = new Uint8Array(d.n);
    st = new Float32Array(d.n).fill(-1);
    discRadius = 0.36 * Math.min(d.area.h, d.area.w * 0.7);
    active = false;
    sprites = [];
    for (let i = 0; i < d.n; i++) {
      tg[i] = targetFor(i, d);
      d.col[i] = tg[i] as number;
    }
    disc.a = state.mode === "approved" ? 1 : 0;
    disc.check = state.mode === "approved" ? 1 : 0;
    field.onTick = tick;
    field.onDraw = overlay;
    field.invalidate();
  }

  /** Recolours every dot toward its new target, as a wave that starts at the plate's centre. */
  function retarget(cx: number, cy: number): void {
    const d = D;
    if (!d) return;
    const now = performance.now();
    const reduce = prefersReducedMotion();
    for (let i = 0; i < d.n; i++) {
      const t = targetFor(i, d);
      if (t === tg[i] && (st[i] as number) < 0) continue;
      tg[i] = t;
      if (reduce) {
        d.col[i] = t;
        st[i] = -1;
      } else {
        st[i] =
          now +
          Math.hypot((d.X[i] as number) - cx, (d.Y[i] as number) - cy) * 0.42;
      }
    }
    if (!reduce) active = true;
    field.invalidate();
  }

  function overlay(ctx: CanvasRenderingContext2D, d: DotData): void {
    if (sprites.length) {
      const now = performance.now();
      for (const q of sprites) {
        const e = ease(clamp((now - spriteStart - q.d) / 820, 0, 1));
        ctx.beginPath();
        ctx.arc(
          lerp(q.x, q.tx, e),
          lerp(q.y, q.ty, e),
          lerp(q.r, q.tr, e),
          0,
          TAU,
        );
        ctx.fillStyle = `rgb(${lerp(q.c[0], GREEN[0], e) | 0},${lerp(q.c[1], GREEN[1], e) | 0},${lerp(q.c[2], GREEN[2], e) | 0})`;
        ctx.fill();
      }
    }
    if (disc.a <= 0) return;
    const { cx, cy } = d.area;
    const k = 1 + 0.035 * Math.sin(Math.PI * clamp(disc.check, 0, 1));
    ctx.save();
    ctx.globalAlpha = disc.a;
    ctx.translate(cx, cy);
    ctx.scale(k, k);
    ctx.beginPath();
    ctx.arc(0, 0, discRadius, 0, TAU);
    ctx.fillStyle = "#3DB873";
    ctx.fill();
    ctx.restore();
    if (disc.check <= 0) return;
    const pts: [number, number][] = [
      [-0.38, 0.02],
      [-0.1, 0.3],
      [0.42, -0.26],
    ];
    const len1 = Math.hypot(0.28, 0.28);
    const len2 = Math.hypot(0.52, 0.56);
    const L = (len1 + len2) * clamp(disc.check, 0, 1);
    const [p0, p1, p2] = pts as [
      [number, number],
      [number, number],
      [number, number],
    ];
    ctx.save();
    ctx.translate(cx, cy);
    ctx.lineWidth = discRadius * 0.13;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.strokeStyle = NIGHT;
    ctx.beginPath();
    ctx.moveTo(p0[0] * discRadius, p0[1] * discRadius);
    if (L <= len1) {
      const f = L / len1;
      ctx.lineTo(
        (p0[0] + (p1[0] - p0[0]) * f) * discRadius,
        (p0[1] + (p1[1] - p0[1]) * f) * discRadius,
      );
    } else {
      ctx.lineTo(p1[0] * discRadius, p1[1] * discRadius);
      const f2 = (L - len1) / len2;
      ctx.lineTo(
        (p1[0] + (p2[0] - p1[0]) * f2) * discRadius,
        (p1[1] + (p2[1] - p1[1]) * f2) * discRadius,
      );
    }
    ctx.stroke();
    ctx.restore();
  }

  /** One animation step. Returns true while the field needs another frame. */
  function tick(now: number, d: DotData): boolean {
    let needMore = false;
    if (active) {
      let liveCount = 0;
      for (let i = 0; i < d.n; i++) {
        const start = st[i] as number;
        if (start < 0) continue;
        const p = (now - start) / 260;
        if (p < 0) {
          liveCount++;
          continue;
        }
        if (p >= 1) {
          d.col[i] = tg[i] as number;
          st[i] = -1;
          d.scl[i] = 1;
          continue;
        }
        if (p >= 0.5) d.col[i] = tg[i] as number;
        d.scl[i] = 1 - 0.34 * Math.sin(Math.PI * p);
        liveCount++;
      }
      active = liveCount > 0;
      if (active) needMore = true;
    }
    // Without a mouse pointer the field does not pull dots back, so the scattered text dots settle here.
    const fine = window.matchMedia(
      "(hover: hover) and (pointer: fine)",
    ).matches;
    if (!(fine && !prefersReducedMotion())) {
      for (const n of d.textIdx) {
        if (d.ox[n] || d.oy[n]) {
          d.ox[n] = (d.ox[n] as number) * 0.9;
          d.oy[n] = (d.oy[n] as number) * 0.9;
          if (Math.abs(d.ox[n] as number) < 0.05) d.ox[n] = 0;
          if (Math.abs(d.oy[n] as number) < 0.05) d.oy[n] = 0;
          needMore = true;
        }
      }
    }
    if (sprites.length) {
      const elapsed = now - spriteStart;
      const endAt = 1120;
      if (elapsed < endAt + 200) needMore = true;
      if (state.mode === "approved") {
        if (elapsed > 700) disc.a = clamp((elapsed - 700) / 220, 0, 1);
        if (elapsed > 940) disc.check = clamp((elapsed - 940) / 460, 0, 1);
        if (elapsed > endAt + 180) {
          sprites = [];
          disc.a = 1;
        }
      }
    }
    if (resetStart) {
      const q = clamp((now - resetStart) / 280, 0, 1);
      disc.a = 1 - q;
      disc.check = disc.check * (1 - q);
      if (q < 1) needMore = true;
      else {
        resetStart = 0;
        disc.a = 0;
        disc.check = 0;
      }
    }
    return needMore;
  }

  fieldEl.addEventListener("dot-ready", (e) =>
    bind((e as CustomEvent<DotData>).detail),
  );
  if (field.dots) bind(field.dots);

  /* ---------- Seen by ---------- */
  function setSegment(view: View, focus = false): void {
    for (const b of segButtons) {
      const on = b.dataset["view"] === view;
      b.setAttribute("aria-checked", String(on));
      b.tabIndex = on ? 0 : -1;
      if (on && focus) b.focus();
    }
    relayLine.classList.toggle("is-on", view === "relay");
  }

  function setView(view: View, focus = false): void {
    if (view === state.view || !D) return;
    state.view = view;
    setSegment(view, focus);
    live.textContent = MESSAGES[view];
    plateEl.setAttribute("aria-label", MESSAGES[view]);
    retarget(D.area.cx, D.area.cy);
  }

  segButtons.forEach((b, i) => {
    const view = b.dataset["view"] as View;
    b.addEventListener("click", () => setView(view));
    b.addEventListener("keydown", (e) => {
      let to = -1;
      if (e.key === "ArrowRight" || e.key === "ArrowDown")
        to = (i + 1) % segButtons.length;
      else if (e.key === "ArrowLeft" || e.key === "ArrowUp")
        to = (i + segButtons.length - 1) % segButtons.length;
      if (to < 0) return;
      e.preventDefault();
      setView(segButtons[to]?.dataset["view"] as View, true);
    });
  });

  function setSegmentsDisabled(disabled: boolean): void {
    for (const b of segButtons) b.disabled = disabled;
  }

  /* ---------- number match ---------- */
  function showResult(ok: boolean): void {
    pick.hidden = true;
    result.hidden = false;
    resultText.innerHTML = ok
      ? "<b>Approved.</b> Only this login was sent."
      : '<b class="is-no">Denied.</b> Nothing was sent.';
    again.textContent = ok ? "Replay" : "Try again";
    again.focus({ preventScroll: true });
  }

  function approve(d: DotData): void {
    state.mode = "approved";
    showResult(true);
    plateEl.setAttribute(
      "aria-label",
      "Approved: the number settled into one solid disc with a check mark",
    );
    retarget(d.area.cx, d.area.cy);
    if (prefersReducedMotion()) {
      disc.a = 1;
      disc.check = 1;
      field.invalidate();
      return;
    }
    // Every dot of the 54 flies to the middle and packs into one disc, nearest first.
    const order = d.textIdx
      .slice()
      .sort(
        (a, b) =>
          Math.hypot(
            (d.X[a] as number) - d.area.cx,
            (d.Y[a] as number) - d.area.cy,
          ) -
          Math.hypot(
            (d.X[b] as number) - d.area.cx,
            (d.Y[b] as number) - d.area.cy,
          ),
      );
    const n = order.length;
    sprites = order.map((i, k) => {
      const a = k * 2.39996;
      const rr = discRadius * Math.sqrt((k + 0.5) / n);
      return {
        x: (d.X[i] as number) + (d.ox[i] as number),
        y: (d.Y[i] as number) + (d.oy[i] as number),
        r: d.R[i] as number,
        c: palette[d.base[i] as number] as Rgb,
        tx: d.area.cx + Math.cos(a) * rr,
        ty: d.area.cy + Math.sin(a) * rr,
        tr: discRadius * Math.sqrt(1 / n) * 1.3,
        d: (k / n) * 300,
      };
    });
    spriteStart = performance.now();
    disc.a = 0;
    disc.check = 0;
    field.invalidate();
  }

  function deny(d: DotData): void {
    state.mode = "denied";
    showResult(false);
    plateEl.setAttribute(
      "aria-label",
      "Denied: the number scattered into noise",
    );
    retarget(d.area.cx, d.area.cy);
    if (prefersReducedMotion()) return;
    let seed = 0x5eed;
    for (const i of d.textIdx) {
      // A fixed sequence, so the scatter is the same every time.
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      const a = (seed / 4294967296) * TAU;
      d.ox[i] = (d.ox[i] as number) + Math.cos(a) * 26 * d.sc;
      d.oy[i] = (d.oy[i] as number) + Math.sin(a) * 26 * d.sc;
    }
    field.invalidate();
  }

  function choose(n: number): void {
    const d = D;
    if (state.mode !== "idle" || !d) return;
    if (state.view === "relay") {
      state.view = "browser";
      setSegment("browser");
    }
    setSegmentsDisabled(true);
    if (n === 54) approve(d);
    else deny(d);
  }

  for (const b of choices)
    b.addEventListener("click", () => choose(Number(b.dataset["n"])));

  again.addEventListener("click", () => {
    const d = D;
    const wasApproved = state.mode === "approved";
    state.mode = "idle";
    sprites = [];
    result.hidden = true;
    pick.hidden = false;
    setSegmentsDisabled(false);
    plateEl.setAttribute("aria-label", MESSAGES[state.view]);
    if (wasApproved && !prefersReducedMotion()) resetStart = performance.now();
    else {
      disc.a = 0;
      disc.check = 0;
    }
    if (d) retarget(d.area.cx, d.area.cy);
    choices[0]?.focus({ preventScroll: true });
  });
}
