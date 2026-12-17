/**
 * How it works: a message made of dots locks into noise, passes the relay as noise and settles back
 * when the matching key opens it, then the answer returns the same way.
 * Drawn on one canvas over three rings. It runs only while the section is on screen and playing.
 */
import { prefersReducedMotion } from "./dots";

type Rgb = [number, number, number];

interface MsgDot {
  tx: number;
  ty: number;
  nx: number;
  ny: number;
  r: number;
  st: number;
  c0: Rgb;
  c1: Rgb;
  ph: number;
}

interface Msg {
  dots: MsgDot[];
}

interface Ring {
  x: number;
  y: number;
  d: number;
}

interface RelayNoise {
  x: number;
  y: number;
  r: number;
  c: Rgb;
}

interface Timeline {
  leg: 0 | 1;
  u: number;
  a: number;
  b: number;
  s: number;
  e: number;
  op: number;
  f: number;
}

const TAU = Math.PI * 2;
const LOOP_SECONDS = 10.8;
const CLOUD: Rgb = [245, 247, 247];
const GLOW: Rgb = [143, 214, 196];
const GREEN: Rgb = [61, 184, 115];
const NOISE: Rgb[] = [
  [23, 69, 75],
  [30, 84, 89],
  [37, 95, 99],
  [45, 107, 110],
  [143, 214, 196],
  [61, 184, 115],
  [245, 247, 247],
  [30, 84, 89],
];
const CAPTIONS: [number, string][][] = [
  [
    [0, "The browser asks for github.com."],
    [0.6, "It locks the request. Only the phone's key opens it."],
    [1.5, "The locked request leaves the browser."],
    [2.3, "The relay carries noise. It can't open it."],
    [2.9, "On to the phone."],
    [3.7, "The phone's key opens it. You approve."],
    [4.4, "Readable on the phone only."],
  ],
  [
    [0, "The phone locks the answer: one login."],
    [0.6, "Locked, it turns to noise again."],
    [1.5, "The answer leaves the phone."],
    [2.3, "The relay carries noise again."],
    [2.9, "On to the browser."],
    [3.7, "The browser's key opens it."],
    [4.4, "Filled."],
  ],
];
const STATIC_CAPTION =
  "The browser locks the request, the relay holds noise, and only the phone's key opens it.";

function cl(x: number): number {
  return Math.max(0, Math.min(1, x));
}

function smooth(x: number): number {
  const t = cl(x);
  return t * t * (3 - 2 * t);
}

function easeCos(p: number): number {
  return 0.5 - 0.5 * Math.cos(Math.PI * cl(p));
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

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

function rgba(c: Rgb, a = 1): string {
  return `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${a})`;
}

/** Where the message is, how locked it is and which leg it is on, at time t (seconds, one loop). */
function timeline(t: number): Timeline {
  const leg = t < 5.1 ? 0 : 1;
  const u = leg ? t - 5.1 : t;
  const a = leg ? 2 : 0;
  const b = leg ? 0 : 2;
  const h = (b - a) / 2;
  let s = a;
  let e = 0;
  let op = 1;
  let f = 0;
  if (u < 0.6) {
    // waiting
  } else if (u < 1.3) e = (u - 0.6) / 0.7;
  else if (u < 1.5) e = 1;
  else if (u < 2.3) {
    s = a + h * easeCos((u - 1.5) / 0.8);
    e = 1;
  } else if (u < 2.9) {
    s = 1;
    e = 1;
  } else if (u < 3.7) {
    s = 1 + h * easeCos((u - 2.9) / 0.8);
    e = 1;
  } else if (u < 4.4) {
    s = b;
    e = 1 - (u - 3.7) / 0.7;
  } else s = b;
  if (u < 0.3) op = easeCos(u / 0.3);
  if (u > 4.85) op = 1 - easeCos((u - 4.85) / 0.25);
  if (leg && u > 4.3)
    f = u < 5.1 ? smooth((u - 4.3) / 0.4) : 1 - smooth((u - 5.1) / 0.5);
  return { leg, u, a, b, s, e, op, f };
}

function captionFor(o: Timeline): string {
  const list = CAPTIONS[o.leg] as [number, string][];
  let text = (list[0] as [number, string])[1];
  for (const [from, line] of list) if (o.u >= from) text = line;
  return text;
}

/** A message as dots: the text sampled on a grid, each dot with a noise position and two colours. */
function makeMessage(text: string, d: number, seed: number): Msg {
  const fs = d * 0.152;
  const off = document.createElement("canvas");
  const o = off.getContext("2d");
  if (!o) return { dots: [] };
  const step = Math.max(1.5, d * 0.0078);
  const rnd = rng(seed);
  const font = `900 ${fs}px "Schibsted Grotesk", system-ui, sans-serif`;
  o.font = font;
  const m = o.measureText(text);
  const tw = Math.ceil(m.width) + 6;
  const asc = Math.ceil(m.actualBoundingBoxAscent);
  const desc = Math.ceil(m.actualBoundingBoxDescent);
  const th = asc + desc + 6;
  off.width = tw;
  off.height = th;
  o.font = font;
  o.fillStyle = "#000";
  o.fillText(text, 3, asc + 3);
  const data = o.getImageData(0, 0, tw, th).data;
  const dots: MsgDot[] = [];
  for (let y = step / 2; y < th; y += step) {
    for (let x = step / 2; x < tw; x += step) {
      if ((data[(Math.floor(y) * tw + Math.floor(x)) * 4 + 3] as number) < 128)
        continue;
      const rr = rnd();
      const c0 = rr < 0.8 ? CLOUD : rr < 0.94 ? GLOW : GREEN;
      const ang = rnd() * TAU;
      const rad = Math.sqrt(rnd());
      const c1 =
        rnd() < 0.55
          ? (NOISE[4 + Math.floor(rnd() * 3)] as Rgb)
          : (NOISE[Math.floor(rnd() * 4)] as Rgb);
      dots.push({
        tx: x - tw / 2,
        ty: y - th / 2,
        nx: Math.cos(ang) * rad * (tw * 0.52 + 6),
        ny: Math.sin(ang) * rad * (th * 1.5 + 8),
        r: step * 0.5,
        st: rnd(),
        c0,
        c1,
        ph: rnd() * TAU,
      });
    }
  }
  return { dots };
}

export function initFlow(): void {
  const found = document.querySelector<HTMLElement>("[data-flow]");
  if (!found) return;
  const box: HTMLElement = found;
  const stage = box.querySelector<HTMLElement>(".home-stage");
  const cv = box.querySelector<HTMLCanvasElement>(".home-flow__cv");
  const g = cv?.getContext("2d");
  const rings = [...box.querySelectorAll<HTMLElement>(".home-node__ring")];
  const cap = box.querySelector<HTMLElement>(".home-flow__cap");
  const btn = box.querySelector<HTMLButtonElement>(".home-play");
  if (!stage || !cv || !g || !cap || !btn || rings.length < 3) return;

  let W = 0;
  let H = 0;
  let dpr = 1;
  let centres: Ring[] = [];
  let messages: Msg[] = [];
  let pulse: [number, number, number] = [0, 0, 0];
  let relayNoise: RelayNoise[] = [];

  function dot(x: number, y: number, r: number, colour: string): void {
    if (!g) return;
    g.beginPath();
    g.arc(x, y, r, 0, TAU);
    g.fillStyle = colour;
    g.fill();
  }

  function layout(): boolean {
    if (!stage || !cv) return false;
    const sr = stage.getBoundingClientRect();
    W = Math.round(sr.width);
    H = Math.round(sr.height);
    if (W < 50 || H < 50) return false;
    dpr = Math.min(2, window.devicePixelRatio || 1);
    cv.width = Math.round(W * dpr);
    cv.height = Math.round(H * dpr);
    centres = rings.map((r) => {
      const b = r.getBoundingClientRect();
      return {
        x: b.left - sr.left + b.width / 2,
        y: b.top - sr.top + b.height / 2,
        d: b.width,
      };
    });
    const first = centres[0] as Ring;
    messages = [
      makeMessage("github.com", first.d, 3),
      makeMessage("alex \u2022\u2022\u2022\u2022", first.d, 8),
    ];
    const rnd = rng(77);
    const d = (centres[1] as Ring).d;
    relayNoise = [];
    for (let i = 0; i < 46; i++) {
      const a = rnd() * TAU;
      const rr = Math.sqrt(rnd()) * d * 0.4;
      relayNoise.push({
        x: Math.cos(a) * rr,
        y: Math.sin(a) * rr,
        r: d * (0.006 + rnd() * 0.01),
        c: NOISE[Math.floor(rnd() * 8)] as Rgb,
      });
    }
    return true;
  }

  function drawBase(filled: number): void {
    if (!g) return;
    const d = (centres[0] as Ring).d;
    // lane: small dots from ring to ring
    for (let i = 0; i < 2; i++) {
      const a = centres[i] as Ring;
      const b = centres[i + 1] as Ring;
      const len = Math.hypot(b.x - a.x, b.y - a.y);
      const n = Math.floor(len / (d * 0.06));
      const ux = (b.x - a.x) / len;
      const uy = (b.y - a.y) / len;
      const r0 = a.d / 2 + d * 0.04;
      for (let k = 0; k < n; k++) {
        const s = r0 + k * d * 0.06;
        if (s > len - r0) break;
        dot(a.x + ux * s, a.y + uy * s, d * 0.007, "rgba(143,214,196,.35)");
      }
    }
    // rings of dots; the relay ring is thinner and holds faint noise
    for (let i = 0; i < 3; i++) {
      const c = centres[i] as Ring;
      const rr = c.d / 2 - d * 0.02;
      const count = Math.round((TAU * rr) / (d * 0.032));
      const relay = i === 1;
      const p = pulse[i] as number;
      g.beginPath();
      g.arc(c.x, c.y, rr - d * 0.035, 0, TAU);
      g.fillStyle = "rgba(23,69,75,.5)";
      g.fill();
      for (let k = 0; k < count; k++) {
        const ang = (k / count) * TAU;
        dot(
          c.x + Math.cos(ang) * rr,
          c.y + Math.sin(ang) * rr,
          d * (relay ? 0.0085 : 0.0105) * (1 + p * 0.5),
          relay ? "#5F7A7D" : rgba(GLOW, 0.55 + p * 0.45),
        );
      }
      if (relay)
        for (const q of relayNoise)
          dot(c.x + q.x, c.y + q.y, q.r, rgba(q.c, 0.45));
    }
    // matching key emblems on the browser and phone rings
    for (const idx of [0, 2]) {
      const c = centres[idx] as Ring;
      const ex = c.x + Math.cos(-Math.PI / 4) * (c.d / 2 - d * 0.02);
      const ey = c.y + Math.sin(-Math.PI / 4) * (c.d / 2 - d * 0.02);
      const p = pulse[idx] as number;
      const er = d * (0.085 + p * 0.02);
      dot(ex, ey, er, "#0F2A2E");
      g.beginPath();
      g.arc(ex, ey, er, 0, TAU);
      g.lineWidth = d * 0.008;
      g.strokeStyle = rgba(GLOW, 0.9);
      g.stroke();
      dot(ex, ey, d * 0.016, rgba(GLOW));
      for (let k = 0; k < 6; k++)
        dot(
          ex + Math.cos((k * TAU) / 6) * d * 0.046,
          ey + Math.sin((k * TAU) / 6) * d * 0.046,
          d * 0.012,
          rgba(GLOW),
        );
    }
    if (filled > 0) {
      const c0 = centres[0] as Ring;
      const fx = c0.x + Math.cos(Math.PI * 0.75) * (c0.d / 2 - d * 0.02);
      const fy = c0.y + Math.sin(Math.PI * 0.75) * (c0.d / 2 - d * 0.02);
      const fr = d * 0.085 * (0.6 + 0.4 * filled);
      g.globalAlpha = filled;
      dot(fx, fy, fr, "#3DB873");
      g.lineWidth = d * 0.012;
      g.lineCap = "round";
      g.lineJoin = "round";
      g.strokeStyle = "#0F2A2E";
      g.beginPath();
      g.moveTo(fx - fr * 0.45, fy + fr * 0.02);
      g.lineTo(fx - fr * 0.1, fy + fr * 0.38);
      g.lineTo(fx + fr * 0.5, fy - fr * 0.32);
      g.stroke();
      g.globalAlpha = 1;
    }
  }

  /** One message at (x, y); e runs from 0 (readable) to 1 (noise). */
  function drawMessage(
    m: Msg,
    x: number,
    y: number,
    e: number,
    alpha: number,
    time: number,
    wave: number,
  ): void {
    if (!g) return;
    g.globalAlpha = alpha;
    for (const q of m.dots) {
      const k = easeCos(cl(e * 1.7 - q.st * 0.7));
      const jitter = k > 0.95 ? 1.6 : 0;
      const px = x + lerp(q.tx, q.nx, k) + Math.cos(q.ph + time * 2.2) * jitter;
      const py = y + lerp(q.ty, q.ny, k) + Math.sin(q.ph + time * 2.6) * jitter;
      const c: Rgb = [
        lerp(q.c0[0], q.c1[0], k),
        lerp(q.c0[1], q.c1[1], k),
        lerp(q.c0[2], q.c1[2], k),
      ];
      dot(
        px,
        py,
        q.r *
          (1 + (wave ? 0.35 * Math.sin(Math.PI * cl(wave - q.st * 0.4)) : 0)),
        rgba(c),
      );
    }
    g.globalAlpha = 1;
  }

  function frame(t: number, time: number): void {
    if (!g || !cap) return;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, W, H);
    const o = timeline(t);
    pulse = [0, 0, 0];
    const lockP =
      o.u > 0.6 && o.u < 1.5 ? smooth(1 - Math.abs((o.u - 1.05) / 0.45)) : 0;
    const openD = (o.u - 3.7) / 0.7;
    pulse[o.a] = lockP * 0.6;
    if (openD > 0 && openD < 1) pulse[o.b] = Math.sin(Math.PI * openD);
    drawBase(o.f);
    const m = messages[o.leg] as Msg;
    const si = Math.floor(o.s);
    const fr = o.s - si;
    const A = centres[Math.min(2, si)] as Ring;
    const B = centres[Math.min(2, si + 1)] as Ring;
    drawMessage(
      m,
      lerp(A.x, B.x, fr),
      lerp(A.y, B.y, fr),
      o.e,
      o.op,
      time,
      openD > 0 && openD < 1 ? openD : 0,
    );
    // a ring of dots opens out from the receiving key
    if (openD > 0.1 && openD < 1) {
      const c = centres[o.b] as Ring;
      const p = smooth(openD);
      const d = c.d;
      g.globalAlpha = (1 - p) * 0.8;
      g.beginPath();
      g.arc(c.x, c.y, d * (0.3 + p * 0.28), 0, TAU);
      g.lineWidth = d * 0.012;
      g.strokeStyle = rgba(GLOW);
      g.setLineDash([d * 0.01, d * 0.035]);
      g.stroke();
      g.setLineDash([]);
      g.globalAlpha = 1;
    }
    const text = captionFor(o);
    if (cap.textContent !== text) cap.textContent = text;
  }

  /** Reduced motion: the browser and relay hold noise, the phone shows the text, keys on both ends. */
  function drawStatic(): void {
    if (!g || !cap) return;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, W, H);
    pulse = [0, 0, 0];
    drawBase(0);
    const m = messages[0] as Msg;
    drawMessage(m, (centres[0] as Ring).x, (centres[0] as Ring).y, 1, 1, 0, 0);
    drawMessage(m, (centres[1] as Ring).x, (centres[1] as Ring).y, 1, 1, 0, 0);
    drawMessage(m, (centres[2] as Ring).x, (centres[2] as Ring).y, 0, 1, 0, 0);
    cap.textContent = STATIC_CAPTION;
  }

  /* ---------- running: only while on screen and playing ---------- */
  let playing = true;
  let visible = false;
  let ready = false;
  let raf = 0;
  let last = 0;
  let clock = 0;

  function loop(now: number): void {
    raf = 0;
    if (!visible || !playing) return;
    clock += Math.min(0.1, (now - last) / 1000);
    last = now;
    frame(clock % LOOP_SECONDS, clock);
    raf = requestAnimationFrame(loop);
  }

  function run(): void {
    if (prefersReducedMotion() || !ready || raf || !visible || !playing) return;
    last = performance.now();
    raf = requestAnimationFrame(loop);
  }

  btn.addEventListener("click", () => {
    playing = !playing;
    btn.setAttribute("aria-pressed", String(!playing));
    btn.textContent = playing ? "Pause" : "Play";
    if (playing) run();
    else if (raf) {
      cancelAnimationFrame(raf);
      raf = 0;
    }
  });
  if (prefersReducedMotion()) btn.hidden = true;

  new IntersectionObserver(
    (entries) => {
      visible = entries[entries.length - 1]?.isIntersecting ?? false;
      if (visible) run();
      else if (raf) {
        cancelAnimationFrame(raf);
        raf = 0;
      }
    },
    { threshold: 0.1 },
  ).observe(box);

  function start(): void {
    if (!layout()) return;
    ready = true;
    box.dataset["ready"] = "true";
    if (prefersReducedMotion()) drawStatic();
    else {
      frame(clock % LOOP_SECONDS, clock);
      run();
    }
  }

  let timer = 0;
  let lastWidth = 0;
  new ResizeObserver(() => {
    const w = stage.getBoundingClientRect().width;
    if (Math.abs(w - lastWidth) < 1) return;
    lastWidth = w;
    window.clearTimeout(timer);
    timer = window.setTimeout(start, 100);
  }).observe(stage);

  // The text is measured in the site font, so wait for it before sampling the message.
  void document.fonts
    .load('900 40px "Schibsted Grotesk"')
    .catch(() => [])
    .then(() => document.fonts.ready)
    .then(start);
}
