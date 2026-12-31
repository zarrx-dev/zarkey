// What the two things drawn on a web page share: the save card and the dropdown
// in login boxes.

import { icon } from "../entrypoints/popup/icons.ts";
import { REQUEST_LIFETIME_MS } from "./config.ts";

export const LIGHT_COLOURS = `
  --zk-surface: #f5f7f7;
  --zk-surface-container: #e8eeee;
  --zk-surface-high: #dfe8e8;
  --zk-on-surface: #0f2a2e;
  --zk-on-surface-variant: #486165;
  --zk-outline: #5f7a7d;
  --zk-outline-variant: #c9d6d7;
  --zk-primary: #1f9a55;
  --zk-on-primary: #ffffff;
  --zk-primary-container: #cdebda;
  --zk-on-primary-container: #0a3a20;
  --zk-disabled-bg: rgba(15, 42, 46, 0.12);
  --zk-disabled-fg: rgba(15, 42, 46, 0.4);`;

export const DARK_COLOURS = `
    --zk-surface: #0e2326;
    --zk-surface-container: #18363a;
    --zk-surface-high: #204247;
    --zk-on-surface: #e4efef;
    --zk-on-surface-variant: #a9c3c5;
    --zk-outline: #7fa0a3;
    --zk-outline-variant: #2f5258;
    --zk-primary: #3db873;
    --zk-on-primary: #06281a;
    --zk-primary-container: #1b4b35;
    --zk-on-primary-container: #cdebda;
    --zk-disabled-bg: rgba(255, 255, 255, 0.12);
    --zk-disabled-fg: rgba(255, 255, 255, 0.4);`;

export const BASE_CSS = `
*, *::before, *::after { box-sizing: border-box; }
button {
  margin: 0;
  padding: 0;
  border: 0;
  background: none;
  color: inherit;
  font: inherit;
  cursor: pointer;
}
button:focus-visible { outline: 2px solid var(--zk-primary); outline-offset: -2px; }
.zk-i {
  width: 24px;
  height: 24px;
  stroke: currentColor;
  fill: none;
  stroke-width: 1.7;
  stroke-linecap: round;
  stroke-linejoin: round;
  flex: none;
}`;

export const ICON_BUTTON_CSS = `
.zk-icon-btn {
  width: 48px;
  height: 48px;
  border-radius: 50%;
  display: grid;
  place-items: center;
  flex: none;
  color: var(--zk-on-surface-variant);
}
.zk-icon-btn:hover { background: var(--zk-surface-container); }`;

export const EXPIRY_CSS = `
.zk-expiry {
  flex: none;
  display: flex;
  align-items: center;
  gap: 12px;
  font-size: 13.5px;
  color: var(--zk-on-surface-variant);
}
.zk-expiry .zk-i { width: 18px; height: 18px; }
.zk-expiry__track {
  flex: 1;
  height: 6px;
  border-radius: 3px;
  position: relative;
  overflow: hidden;
  background: var(--zk-outline-variant);
}
.zk-expiry__track i {
  position: absolute;
  left: 0;
  top: 0;
  bottom: 0;
  border-radius: 3px;
  background: var(--zk-primary);
}
.zk-expiry b {
  font-family: ui-monospace, monospace;
  font-weight: 500;
  font-variant-numeric: tabular-nums;
  color: var(--zk-on-surface);
}`;

export const BUTTON_CSS = `
.zk-btn {
  flex: none;
  width: 100%;
  min-height: 48px;
  padding: 0 24px;
  border-radius: 24px;
  font-size: 15.5px;
  font-weight: 600;
  text-align: center;
}
.zk-btn--filled { background: var(--zk-primary); color: var(--zk-on-primary); }
.zk-btn--outlined { border: 1px solid var(--zk-outline); color: var(--zk-on-surface); }
.zk-btn--text { padding: 0 14px; color: var(--zk-primary); }
.zk-btn:disabled {
  background: var(--zk-disabled-bg);
  color: var(--zk-disabled-fg);
  border-color: transparent;
  cursor: default;
}`;

export const MENU_ITEM_CSS = `
.zk-menu__item {
  display: flex;
  align-items: center;
  gap: 12px;
  width: 100%;
  min-height: 44px;
  padding: 0 12px;
  border-radius: 8px;
  font-size: 15px;
  font-weight: 500;
  text-align: left;
}
.zk-menu__item:hover { background: var(--zk-surface-container); }
.zk-menu__item .zk-i { width: 20px; height: 20px; color: var(--zk-on-surface-variant); }
.zk-menu__item > span { flex: 1; min-width: 0; overflow-wrap: anywhere; }
.zk-menu__item .zk-menu__check { color: var(--zk-primary); }
.zk-menu__item.is-on { background: var(--zk-primary-container); color: var(--zk-on-primary-container); }
.zk-menu__item.is-on .zk-i { color: var(--zk-on-primary-container); }`;

/** Read out, not seen. */
export const LIVE_CSS = `
.zk-live {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}`;

export function el(tag: string, className: string, text = ""): HTMLElement {
  const node = document.createElement(tag);
  node.className = className;
  node.textContent = text;
  return node;
}

export function svg(name: string): Element {
  const holder = document.createElement("span");
  holder.innerHTML = icon(name);
  return holder.firstElementChild as Element;
}

export function expiry(): HTMLElement {
  const node = el("div", "zk-expiry");
  const track = el("span", "zk-expiry__track");
  track.append(el("i", ""));
  node.append(svg("clock"), el("span", "", "Expires in"), track, el("b", ""));
  return node;
}

/** Puts the time left on the expiry line inside `box`. */
export function drawExpiry(box: HTMLElement, deadline: number): void {
  const left = Math.max(0, deadline - Date.now());
  const bar = box.querySelector<HTMLElement>(".zk-expiry__track i");
  const time = box.querySelector(".zk-expiry b");
  const seconds = Math.ceil(left / 1000);
  if (bar && time) {
    bar.style.width = `${Math.round((100 * left) / REQUEST_LIFETIME_MS)}%`;
    time.textContent = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
  }
}
