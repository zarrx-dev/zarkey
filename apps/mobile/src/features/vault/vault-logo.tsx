import { useEffect, useRef, useState } from "react";
import { Easing } from "react-native";
import Svg, { Circle, G, Path, Rect } from "react-native-svg";
import { SETTLE_MS } from "../../lib/motion";
import { reduceMotionOn, useReduceMotion } from "../../lib/reduce-motion";

// The shapes, colours and timings of design 2026-12-29-12. The tile is dark in both themes.
const TILE = "#0F2A2E";
const GREY = [0x5f, 0x7a, 0x7d] as const;
const GREEN = [0x3d, 0xb8, 0x73] as const;
const EYE = "#F5F7F7";
const SHUT = "#A9BCBE";

const RADIUS = 28;
const AROUND = 2 * Math.PI * RADIUS;
/** Part of the ring the green arc leaves grey, in hundredths. */
const GAP = 30;

const OPEN_MS = 1050;
const CLOSE_MS = 550;
const BLINK_AT = 750;
const BLINK_HALF = 150;

const SWEEP = Easing.bezier(0.2, 0.8, 0.2, 1);
const SOFT = Easing.bezier(0.25, 0.1, 0.25, 1);
const IN_OUT = Easing.bezier(0.42, 0, 0.58, 1);

/** How far a step that starts at `delay` has got at `ms`, 0 to 1. */
function part(ms: number, delay: number, duration: number, easing = SOFT) {
  const t = Math.min(1, Math.max(0, (ms - delay) / duration));
  return t === 0 || t === 1 ? t : easing(t);
}

function blink(ms: number): number {
  const phase = (ms - BLINK_AT) / BLINK_HALF;
  if (phase <= 0 || phase >= 2) return 1;
  return phase < 1 ? 1 - 0.9 * IN_OUT(phase) : 0.1 + 0.9 * IN_OUT(phase - 1);
}

/** The picture `ms` after the change to open or shut; Infinity is the resting picture. */
function frame(open: boolean, ms: number) {
  if (open) {
    return {
      offset: 100 - (100 - GAP) * part(ms, 0, 550, SWEEP),
      arc: part(ms, 0, 50),
      shut: 1 - part(ms, 0, 150),
      eye: part(ms, 0, 150),
      eyeScale: (0.1 + 0.9 * part(ms, 0, 250)) * blink(ms),
      green: part(ms, 0, 300),
    };
  }
  return {
    offset: GAP + (100 - GAP) * part(ms, 0, 550, SWEEP),
    arc: 1 - part(ms, 450, 100, Easing.linear),
    shut: part(ms, 0, 150),
    eye: 1 - part(ms, 0, 150),
    eyeScale: 1 - 0.9 * part(ms, 0, 250),
    green: 1 - part(ms, 0, 300),
  };
}

function mix(t: number): string {
  const [r, g, b] = GREY.map((from, i) =>
    Math.round(from + ((GREEN[i] ?? from) - from) * t),
  );
  return `rgb(${r}, ${g}, ${b})`;
}

/**
 * Time since `open` last changed, run once per change. SVG values cannot use the native
 * driver, so frames are counted here and stop when the change is over.
 */
function useSinceChange(open: boolean): number {
  const reduce = useReduceMotion();
  const drawn = useRef(open);
  const [at, setAt] = useState({ open, ms: Number.POSITIVE_INFINITY });

  useEffect(() => {
    // Nothing plays on mount.
    if (drawn.current === open) return;
    drawn.current = open;
    const rest = () => setAt({ open, ms: Number.POSITIVE_INFINITY });
    if (reduceMotionOn()) {
      rest();
      return;
    }
    const duration = open ? OPEN_MS : CLOSE_MS;
    const start = Date.now();
    let next = requestAnimationFrame(function step() {
      const ms = Date.now() - start;
      if (ms >= duration) {
        rest();
        return;
      }
      setAt({ open, ms });
      next = requestAnimationFrame(step);
    });
    // Ends at the resting picture even if no frame ever comes.
    const timer = setTimeout(rest, duration + SETTLE_MS);
    return () => {
      cancelAnimationFrame(next);
      clearTimeout(timer);
    };
  }, [open]);

  if (reduce) return Number.POSITIVE_INFINITY;
  // The render before the effect starts from the beginning, not from the end.
  return at.open === open ? at.ms : 0;
}

/** The sleeping face: eyes shut and a grey ring while locked, awake with a green ring. */
export function VaultLogo({ open, size }: { open: boolean; size: number }) {
  const look = frame(open, useSinceChange(open));
  const tint = mix(look.green);
  return (
    <Svg width={size} height={size} viewBox="0 0 108 108">
      <Rect width={108} height={108} rx={24} fill={TILE} />
      <G transform="translate(54 54) scale(1.25) translate(-54 -54)">
        <Circle
          cx={54}
          cy={54}
          r={RADIUS}
          fill="none"
          stroke={mix(0)}
          strokeWidth={7}
        />
        {look.arc > 0 ? (
          <G transform="rotate(-90 54 54)">
            <Circle
              cx={54}
              cy={54}
              r={RADIUS}
              fill="none"
              stroke={mix(1)}
              strokeWidth={7}
              strokeLinecap="round"
              strokeDasharray={[AROUND, AROUND * 2]}
              strokeDashoffset={(AROUND * look.offset) / 100}
              opacity={look.arc}
            />
          </G>
        ) : null}
        {look.eye > 0
          ? [41, 67].map((x) => (
              <G
                key={x}
                transform={`translate(${x} 54) scale(1 ${look.eyeScale}) translate(${-x} -54)`}
              >
                <Circle
                  cx={x}
                  cy={54}
                  r={5}
                  fill="none"
                  stroke={EYE}
                  strokeWidth={3}
                  opacity={look.eye}
                />
              </G>
            ))
          : null}
        <Circle cx={54} cy={54} r={6.5} fill={tint} />
        {look.shut > 0 ? (
          <Path
            d="M35.5 53q5.5 5 11 0M61.5 53q5.5 5 11 0"
            fill="none"
            stroke={SHUT}
            strokeWidth={3}
            strokeLinecap="round"
            opacity={look.shut}
          />
        ) : null}
      </G>
    </Svg>
  );
}
