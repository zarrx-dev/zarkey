/**
 * Try page: a simulated sign-in. A browser asks, a phone shows three numbers, the visitor taps the match
 * and approves with a fingerprint. Everything is drawn here: nothing typed or chosen leaves the page
 * (no network calls, no storage).
 *
 * The flow itself is the pure state machine in try-machine.ts. This file draws its state: the simulated
 * browser and phone, the progress dots, the spoken caption, the countdown and the number made of dots.
 */
import { type DotData, DotField, initDots, prefersReducedMotion } from "./dots";
import {
  CAPTION_SENDING,
  CAPTIONS,
  formatTime,
  INITIAL,
  remainingMs,
  remainingPercent,
  step,
  stepsFor,
  type TryAction,
  type TryModel,
  type TryState,
} from "./try-machine";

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
const GREEN_HEX = "#3DB873";
const NIGHT_HEX = "#0F2A2E";
const USER = "alex@example.com";
const PASS = "xxxxxxxxxxxx";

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

function plateLabel(state: TryState, code: number): string {
  switch (state) {
    case "requested":
    case "match":
      return `The number ${code}, made of dots`;
    case "wrong":
      return "Denied: the number scattered into noise";
    case "done":
      return "Approved: the number settled into one disc with a check mark";
    case "expired":
      return "Expired: the number faded into the dots";
    case "start":
      return "Field of dots";
  }
}

/**
 * The number plate in the dot field behind the title. The number appears in the dots when the request is
 * sent, turns into plain noise when it is denied, fades into the field when it expires, and settles into
 * one green disc with a check mark when the fingerprint is accepted.
 */
function createPlate(
  root: HTMLElement,
  field: DotField,
  plateEl: HTMLElement,
): { setMode(state: TryState, code: number): void } {
  let D: DotData | null = null;
  let tg = new Uint8Array(0);
  let ts = new Float32Array(0);
  let inPlate = new Uint8Array(0);
  let palette: Rgb[] = [];
  let discRadius = 0;
  let mode: TryState = "start";
  let active = false;
  let sprites: Sprite[] = [];
  let spriteStart = 0;
  let resetStart = 0;
  let reveal = false;
  const disc = { a: 0, check: 0 };

  function targetFor(i: number, d: DotData): number {
    // Denied and expired: every dot of the plate takes its noise colour, so no trace of the number is left.
    if ((mode === "wrong" || mode === "expired") && inPlate[i]) {
      return d.noise[i] as number;
    }
    if (d.inText[i] && (mode === "done" || mode === "start")) {
      return d.field[i] as number;
    }
    return d.base[i] as number;
  }

  function bind(d: DotData): void {
    D = d;
    palette = d.palette.map(hexToRgb);
    const a = d.area;
    inPlate = new Uint8Array(d.n);
    for (let i = 0; i < d.n; i++) {
      const x = d.X[i] as number;
      const y = d.Y[i] as number;
      inPlate[i] =
        x >= a.x && x <= a.x + a.w && y >= a.y && y <= a.y + a.h ? 1 : 0;
    }
    tg = new Uint8Array(d.n);
    ts = new Float32Array(d.n).fill(-1);
    discRadius = 0.36 * Math.min(a.h, a.w * 0.7);
    active = false;
    sprites = [];
    const animate = reveal && (mode === "requested" || mode === "match");
    reveal = false;
    // A new number starts hidden in the field and then appears as a wave.
    const real = mode;
    if (animate && !prefersReducedMotion()) mode = "start";
    for (let i = 0; i < d.n; i++) {
      tg[i] = targetFor(i, d);
      d.col[i] = tg[i] as number;
    }
    mode = real;
    disc.a = mode === "done" ? 1 : 0;
    disc.check = mode === "done" ? 1 : 0;
    field.onTick = tick;
    field.onDraw = overlay;
    if (animate && !prefersReducedMotion()) retarget();
    else field.invalidate();
    root.dataset["dots"] = "ready";
  }

  /** Recolours every dot toward its new target, as a wave that starts at the plate's centre. */
  function retarget(): void {
    const d = D;
    if (!d) return;
    const { cx, cy } = d.area;
    const now = performance.now();
    const reduce = prefersReducedMotion();
    for (let i = 0; i < d.n; i++) {
      const t = targetFor(i, d);
      if (t === tg[i] && (ts[i] as number) < 0) continue;
      tg[i] = t;
      if (reduce) {
        d.col[i] = t;
        ts[i] = -1;
      } else {
        ts[i] =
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
    ctx.fillStyle = GREEN_HEX;
    ctx.fill();
    ctx.restore();
    if (disc.check <= 0) return;
    const [p0, p1, p2] = [
      [-0.38, 0.02],
      [-0.1, 0.3],
      [0.42, -0.26],
    ] as [[number, number], [number, number], [number, number]];
    const len1 = Math.hypot(0.28, 0.28);
    const len2 = Math.hypot(0.52, 0.56);
    const L = (len1 + len2) * clamp(disc.check, 0, 1);
    ctx.save();
    ctx.translate(cx, cy);
    ctx.lineWidth = discRadius * 0.13;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.strokeStyle = NIGHT_HEX;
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
      let live = 0;
      for (let i = 0; i < d.n; i++) {
        const start = ts[i] as number;
        if (start < 0) continue;
        const p = (now - start) / 260;
        if (p < 0) {
          live++;
          continue;
        }
        if (p >= 1) {
          d.col[i] = tg[i] as number;
          ts[i] = -1;
          d.scl[i] = 1;
          continue;
        }
        if (p >= 0.5) d.col[i] = tg[i] as number;
        d.scl[i] = 1 - 0.34 * Math.sin(Math.PI * p);
        live++;
      }
      active = live > 0;
      if (active) needMore = true;
    }
    // Without a mouse pointer the field does not pull dots back, so any moved dots settle here.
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
      if (mode === "done") {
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

  /** Every dot of the number flies to the middle and packs into one disc, nearest first. */
  function settle(d: DotData): void {
    const { cx, cy } = d.area;
    const order = d.textIdx
      .slice()
      .sort(
        (a, b) =>
          Math.hypot((d.X[a] as number) - cx, (d.Y[a] as number) - cy) -
          Math.hypot((d.X[b] as number) - cx, (d.Y[b] as number) - cy),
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
        tx: cx + Math.cos(a) * rr,
        ty: cy + Math.sin(a) * rr,
        tr: discRadius * Math.sqrt(1 / n) * 1.3,
        d: (k / n) * 300,
      };
    });
    spriteStart = performance.now();
    disc.a = 0;
    disc.check = 0;
    field.invalidate();
  }

  field.el.addEventListener("dot-ready", (e) =>
    bind((e as CustomEvent<DotData>).detail),
  );
  if (field.dots) bind(field.dots);

  return {
    setMode(state, code) {
      const was = mode;
      mode = state;
      plateEl.setAttribute("aria-label", plateLabel(state, code));
      if (state === "requested") {
        sprites = [];
        resetStart = 0;
        disc.a = 0;
        disc.check = 0;
        if (String(code) !== field.el.getAttribute("data-text")) {
          // A new number: the field rebuilds with it, and bind() then shows it as a wave.
          reveal = !prefersReducedMotion();
          field.setText(String(code));
        } else if (D) retarget();
        return;
      }
      reveal = false;
      const d = D;
      if (!d) return;
      if (state === "done") {
        retarget();
        if (prefersReducedMotion()) {
          disc.a = 1;
          disc.check = 1;
          field.invalidate();
        } else settle(d);
        return;
      }
      if (was === "done") {
        sprites = [];
        if (prefersReducedMotion()) {
          disc.a = 0;
          disc.check = 0;
        } else resetStart = performance.now();
      }
      retarget();
    },
  };
}

export function initTry(): void {
  const found0 = document.querySelector<HTMLElement>("[data-try]");
  if (!found0) return;
  const root: HTMLElement = found0;
  initDots();
  const fieldEl = need<HTMLElement>(root, "[data-dot-field]");
  const found = DotField.of(fieldEl);
  if (!found) return;
  const plate = createPlate(root, found, need<HTMLElement>(root, ".try-plate"));

  const all = <T extends HTMLElement>(selector: string): T[] => [
    ...root.querySelectorAll<T>(selector),
  ];
  const caption = need<HTMLElement>(root, ".try-caption");
  const userEl = need<HTMLInputElement>(root, '[data-field="user"]');
  const passEl = need<HTMLInputElement>(root, '[data-field="pass"]');
  const ext = need<HTMLButtonElement>(root, ".try-ext");
  const stage = need<HTMLElement>(root, ".try-stage");
  const packet = need<HTMLElement>(root, ".try-packet");
  const nums = all<HTMLButtonElement>("[data-n]");
  const stepEls = all<HTMLElement>(".try-steps li");

  let model: TryModel = INITIAL;
  let touched = false;
  let byKeyboard = false;
  let timers: number[] = [];
  let ticker = 0;
  let flight: Animation | null = null;

  function clearTimers(): void {
    for (const t of timers) window.clearTimeout(t);
    timers = [];
    window.clearInterval(ticker);
    ticker = 0;
    if (flight) {
      flight.cancel();
      flight = null;
    }
  }

  function later(fn: () => void, ms: number): void {
    timers.push(window.setTimeout(fn, ms));
  }

  function show(name: TryState, signed: boolean): void {
    for (const el of all("[data-s]")) {
      const list = ` ${el.dataset["s"] ?? ""} `;
      el.hidden = !(
        list.includes(` ${name} `) ||
        (signed && list.includes(" signed "))
      );
    }
  }

  function showPhone(name: string): void {
    for (const el of all("[data-p]")) el.hidden = el.dataset["p"] !== name;
  }

  function paint(ms: number, percent: number): void {
    root.style.setProperty("--try-p", `${percent.toFixed(1)}%`);
    for (const t of all("[data-time]")) t.textContent = formatTime(ms);
  }

  function focusFirst(selector: string): void {
    if (!touched) return;
    const el = root.querySelector<HTMLElement>(selector);
    if (!el || el.closest("[hidden]")) return;
    el.focus({ preventScroll: true });
    // A keyboard user must see where focus went; a mouse user keeps the page where it is.
    if (byKeyboard) el.scrollIntoView({ block: "nearest", inline: "nearest" });
  }

  /** The lock packet flies from the toolbar button to the phone. */
  function fly(): void {
    const from = ext.getBoundingClientRect();
    const to = need<HTMLElement>(
      root,
      ".try-phone .phone",
    ).getBoundingClientRect();
    const sr = stage.getBoundingClientRect();
    const x0 = from.left + from.width / 2 - sr.left;
    const y0 = from.top + from.height / 2 - sr.top;
    const x1 = to.left + to.width / 2 - sr.left;
    const y1 = to.top + to.height * 0.45 - sr.top;
    flight = packet.animate(
      [
        { transform: `translate(${x0}px,${y0}px)`, opacity: 0 },
        { transform: `translate(${x0}px,${y0}px)`, opacity: 1, offset: 0.12 },
        { transform: `translate(${x1}px,${y1}px)`, opacity: 1, offset: 0.88 },
        { transform: `translate(${x1}px,${y1}px)`, opacity: 0 },
      ],
      { duration: 1000, easing: "ease-in-out" },
    );
  }

  function type(el: HTMLInputElement, text: string, done: () => void): void {
    let i = 0;
    ticker = window.setInterval(() => {
      i++;
      el.value = text.slice(0, i);
      if (i >= text.length) {
        window.clearInterval(ticker);
        ticker = 0;
        done();
      }
    }, 55);
  }

  function render(next: TryModel): void {
    clearTimers();
    model = next;
    const state = next.state;
    const reduce = prefersReducedMotion();
    root.setAttribute("data-state", state);
    show(state, false);
    stepsFor(state).forEach((view, i) => {
      const li = stepEls[i];
      if (!li) return;
      li.classList.toggle("is-done", view.done);
      li.classList.toggle("is-fail", view.fail);
      if (view.current) li.setAttribute("aria-current", "step");
      else li.removeAttribute("aria-current");
    });
    caption.textContent =
      state === "done" && !reduce ? CAPTION_SENDING : CAPTIONS[state];
    ext.disabled = state !== "start";
    if (state !== "done") {
      userEl.value = "";
      passEl.value = "";
    }

    const hasCode = state === "requested" || state === "match";
    for (const el of all("[data-code]")) {
      el.textContent = hasCode ? String(next.code) : "";
    }
    nums.forEach((b, i) => {
      const value = state === "requested" ? next.options[i] : undefined;
      b.textContent = value === undefined ? "" : String(value);
      if (value === undefined) {
        b.removeAttribute("data-n");
        b.removeAttribute("aria-label");
      } else {
        b.dataset["n"] = String(value);
        b.setAttribute("aria-label", `Tap ${value}`);
      }
    });
    plate.setMode(state, next.code);

    switch (state) {
      case "start":
        showPhone("start");
        focusFirst(".try-ext");
        return;
      case "requested": {
        const now = Date.now();
        paint(remainingMs(next, now), remainingPercent(next, now));
        ticker = window.setInterval(() => {
          const t = Date.now();
          dispatch({ type: "tick", now: t });
          if (model.state === "requested") {
            paint(remainingMs(model, t), remainingPercent(model, t));
          }
        }, 200);
        if (reduce) {
          showPhone("requested");
          focusFirst(".ap-num");
        } else {
          showPhone("start");
          fly();
          later(() => showPhone("requested"), 900);
          later(() => focusFirst(".ap-num"), 950);
        }
        return;
      }
      case "match":
        showPhone("match");
        focusFirst(".ap-fp");
        return;
      case "done": {
        showPhone("done");
        const finish = (): void => {
          show("done", true);
          caption.textContent = CAPTIONS.done;
          focusFirst('.try-btns [data-act="restart"]');
        };
        if (reduce) {
          userEl.value = USER;
          passEl.value = PASS;
          finish();
          return;
        }
        later(() => {
          type(userEl, USER, () =>
            type(passEl, PASS, () => later(finish, 350)),
          );
        }, 250);
        return;
      }
      case "wrong":
      case "expired":
        showPhone(state);
        focusFirst('.try-btns [data-act="restart"]');
        return;
    }
  }

  function dispatch(action: TryAction): void {
    const next = step(model, action);
    if (next !== model) render(next);
  }

  root.addEventListener("keydown", () => {
    byKeyboard = true;
  });
  root.addEventListener("pointerdown", () => {
    byKeyboard = false;
  });

  root.addEventListener("click", (e) => {
    const target = e.target;
    if (!(target instanceof Element)) return;
    const b = target.closest<HTMLElement>("[data-act], [data-n]");
    if (!b || !root.contains(b)) return;
    touched = true;
    const now = Date.now();
    const value = b.dataset["n"];
    if (value !== undefined) {
      dispatch({ type: "pick", now, value: Number(value) });
      return;
    }
    switch (b.dataset["act"]) {
      case "open":
        dispatch({ type: "open", now, random: Math.random });
        break;
      case "deny":
        dispatch({ type: "deny", now });
        break;
      case "finger":
        dispatch({ type: "finger", now });
        break;
      case "restart":
        dispatch({ type: "restart" });
        break;
    }
  });

  render(INITIAL);
}
