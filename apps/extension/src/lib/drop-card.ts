// The icon in a login box and the dropdown under it. Like the save card it sits
// in a closed shadow root. It never gets a login: only a generated password
// passes through, while its panel is open.

import type { BoxKind, DropView, Want } from "./drop-messages.ts";
import {
  BASE_CSS,
  BUTTON_CSS,
  DARK_COLOURS,
  drawExpiry,
  EXPIRY_CSS,
  el,
  expiry,
  ICON_BUTTON_CSS,
  LIGHT_COLOURS,
  LIVE_CSS,
  MENU_ITEM_CSS,
  svg,
} from "./page-ui.ts";

/** How long the dropdown must have been in one place before a pick counts. */
export const MIN_SHOWN_MS = 300;
/** A narrower box is one of a row of code boxes: no icon fits in it. */
export const MIN_ICON_BOX = 120;

const ICON_SIZE = 32;
const GAP = 6;
const EDGE = 8;

const LOGO =
  '<svg class="zk-logo" viewBox="0 0 108 108" aria-hidden="true"><rect width="108" height="108" rx="24" fill="#0F2A2E"/><g transform="translate(54 54) scale(1.25) translate(-54 -54)"><circle cx="54" cy="54" r="28" fill="none" stroke="#5F7A7D" stroke-width="7"/><circle cx="54" cy="54" r="28" fill="none" stroke="#3DB873" stroke-width="7" stroke-linecap="round" stroke-dasharray="123 176" transform="rotate(-90 54 54)"/><circle cx="41" cy="54" r="5" fill="none" stroke="#F5F7F7" stroke-width="3"/><circle cx="54" cy="54" r="6.5" fill="#3DB873"/><circle cx="67" cy="54" r="5" fill="none" stroke="#F5F7F7" stroke-width="3"/></g></svg>';

const CSS = `
.zk-fill {${LIGHT_COLOURS}
  color: var(--zk-on-surface);
  font: 400 16px / 1.3 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
  text-align: left;
}
@media (prefers-color-scheme: dark) {
  .zk-fill {${DARK_COLOURS}
  }
}
${BASE_CSS}
${ICON_BUTTON_CSS}
${EXPIRY_CSS}
${BUTTON_CSS}
${MENU_ITEM_CSS}
.zk-in {
  position: absolute;
  width: 32px;
  height: 32px;
  border-radius: 6px;
  display: grid;
  place-items: center;
}
.zk-in:hover, .zk-in[aria-expanded="true"] { background: var(--zk-surface-container); }
.zk-logo { width: 22px; height: 22px; border-radius: 6px; display: block; }
.zk-drop {
  position: absolute;
  overflow-y: auto;
  overscroll-behavior: contain;
  padding: 4px;
  border-radius: 12px;
  background: var(--zk-surface);
  box-shadow: 0 10px 28px -8px rgba(10, 29, 32, 0.5);
}
.zk-menu__item > span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.zk-menu__item:disabled { background: none; color: var(--zk-disabled-fg); cursor: default; }
.zk-menu__item:disabled .zk-i { color: var(--zk-disabled-fg); }
.zk-drop__phones {
  position: relative;
  max-height: 176px;
  overflow-y: auto;
  overscroll-behavior: contain;
}
.zk-drop__hide {
  width: 100%;
  min-height: 40px;
  margin-top: 4px;
  padding: 0 12px;
  border-top: 1px solid var(--zk-outline-variant);
  color: var(--zk-on-surface-variant);
  font-size: 13.5px;
  text-align: left;
}
.zk-drop__hide.is-on { background: var(--zk-primary-container); color: var(--zk-on-primary-container); }
.zk-drop--panel { padding: 16px; display: flex; flex-direction: column; gap: 14px; }
.zk-drop__ask { display: flex; align-items: center; gap: 16px; }
.zk-drop > .zk-drop__ask:not(:only-child) { padding: 12px; }
.zk-drop--panel > .zk-drop__ask:not(:only-child) { padding: 0; }
.zk-drop__ask > .zk-i { color: var(--zk-on-surface-variant); }
.zk-drop__num {
  flex: none;
  min-width: 72px;
  text-align: center;
  font-size: 56px;
  line-height: 1;
  font-weight: 500;
  font-variant-numeric: tabular-nums;
  color: var(--zk-primary);
}
.zk-drop__text { min-width: 0; overflow-wrap: anywhere; }
.zk-drop__text b { display: block; font-size: 16px; font-weight: 600; line-height: 1.25; }
.zk-drop__text small {
  display: block;
  margin-top: 3px;
  font-size: 13.5px;
  color: var(--zk-on-surface-variant);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.zk-drop__pw { display: flex; align-items: center; gap: 4px; }
.zk-drop__pw code { flex: 1; min-width: 0; font: 500 17px / 1.35 ui-monospace, monospace; overflow-wrap: anywhere; }
.zk-drop__pw .zk-icon-btn { width: 40px; height: 40px; }
.zk-btn.is-on, .zk-icon-btn.is-on { outline: 2px solid var(--zk-primary); outline-offset: 2px; }
${LIVE_CSS}
`;

/** Set inline and as important, so no page style can move or hide it. */
const HOST_STYLE: [string, string][] = [
  ["all", "initial"],
  ["display", "block"],
  ["position", "fixed"],
  ["left", "0px"],
  ["top", "0px"],
  ["width", "0px"],
  ["height", "0px"],
  ["margin", "0px"],
  ["padding", "0px"],
  ["border", "0px"],
  ["overflow", "visible"],
  ["z-index", "2147483647"],
];

export type DropAction =
  | { type: "toggle" }
  | { type: "fill"; phoneId: string; want: Want }
  | { type: "cancel" }
  | { type: "generate" }
  | { type: "use"; password: string }
  | { type: "hide" };

export interface Shown {
  box: HTMLInputElement;
  kind: BoxKind;
  view: DropView;
  open: boolean;
}

/** Whether the element and everything around it is drawn plainly, as it is. */
export function drawnPlainly(host: Element): boolean {
  const win = host.ownerDocument.defaultView ?? window;
  for (let n: Element | null = host; n; n = n.parentElement) {
    const style = win.getComputedStyle(n);
    const is = (name: string) => style.getPropertyValue(name);
    const set = (name: string, ...plain: string[]) =>
      !["", "initial", "none", ...plain].includes(is(name));
    if (
      is("display") === "none" ||
      is("visibility") === "hidden" ||
      is("visibility") === "collapse" ||
      is("content-visibility") === "hidden" ||
      Number.parseFloat(is("opacity")) < 1 ||
      set("filter") ||
      set("clip-path") ||
      set("clip", "auto") ||
      set("mask-image") ||
      set("scale", "1") ||
      set("rotate") ||
      set("zoom", "1", "normal") ||
      (set("transform") && !onlyMoves(is("transform")))
    ) {
      return false;
    }
  }
  return true;
}

/** A centred dialog is often placed with a transform that only moves it. */
function onlyMoves(transform: string): boolean {
  const matrix = /^matrix\(([^)]*)\)$/.exec(transform);
  if (!matrix) {
    return /^(translate(X|Y|3d)?\([^)]*\)\s*)+$/.test(transform);
  }
  const [a, b, c, d] = matrix[1].split(",").map(Number);
  return [a - 1, b, c, d - 1].every((off) => Math.abs(off) < 0.001);
}

/**
 * Whether a pick at this point is one the person meant: against a page that
 * hides, covers or moves the dropdown to get a click out of them.
 */
export function pickCounts(pick: {
  host: Element;
  point: { x: number; y: number };
  /** Time in this place; null where that does not matter (the icon). */
  shownFor: number | null;
  /** What IntersectionObserver says; true where the browser cannot tell. */
  visible: boolean;
}): boolean {
  if (pick.shownFor !== null && pick.shownFor < MIN_SHOWN_MS) {
    return false;
  }
  return (
    pick.visible &&
    document.elementFromPoint?.(pick.point.x, pick.point.y) === pick.host &&
    drawnPlainly(pick.host)
  );
}

/** Whether IntersectionObserver can tell that something is covered. */
function tracksVisibility(): boolean {
  return (
    typeof IntersectionObserverEntry !== "undefined" &&
    "isVisible" in IntersectionObserverEntry.prototype
  );
}

function centre(node: Element): { x: number; y: number } {
  const r = node.getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
}

function isModal(node: Node): boolean {
  if (!(node instanceof HTMLDialogElement)) {
    return false;
  }
  try {
    return node.matches(":modal");
  } catch {
    return false;
  }
}

/** Where the host goes: outside a modal dialog it would be inert. */
function parentFor(box: Element): Element {
  for (let n: Element | null = box; n; n = n.parentElement) {
    if (isModal(n)) {
      return n;
    }
  }
  // On the root element: a transform on the body would move a fixed box.
  return document.documentElement;
}

/** The left edge of the icon: at the box's right end, clear of its controls. */
function iconLeft(
  box: HTMLInputElement,
  r: DOMRect,
  host: Element | null,
): number {
  let left = r.right - ICON_SIZE - 4;
  const y = r.top + r.height / 2;

  function control(node: Element): DOMRect | null {
    if (node === box || node === host) {
      return null;
    }
    const found =
      node.closest('button, [role="button"]') ??
      node.closest("svg") ??
      (node.tagName === "IMG" ? node : null);
    if (!found || found.contains(box)) {
      return null;
    }
    const rect = found.getBoundingClientRect();
    // Something as wide as half the box is not a control at its end.
    return rect.width > 0 && rect.width < r.width / 2 && rect.left < r.right
      ? rect
      : null;
  }

  for (let tries = 0; tries < 4 && document.elementsFromPoint; tries += 1) {
    const hit = [left + 2, left + ICON_SIZE / 2, left + ICON_SIZE - 2]
      .flatMap((x) => document.elementsFromPoint(x, y))
      .map(control)
      .find((rect) => rect !== null && rect.left < left + ICON_SIZE);
    if (!hit) {
      break;
    }
    left = hit.left - ICON_SIZE - 2;
  }
  return Math.max(r.left, left);
}

export function createDropCard(
  act: (action: DropAction) => void,
  /** The box scrolled away or was hidden. */
  lost: () => void,
  trusted: (event: Event) => boolean = (event) => event.isTrusted,
) {
  let host: HTMLElement | null = null;
  let wrap: HTMLElement;
  let live: HTMLElement;
  let iconButton: HTMLElement;
  let panel: HTMLElement;
  let shown: Shown | null = null;
  let password = "";
  let drawn = "";
  let active = -1;
  let frame: number | undefined;
  let ticker: ReturnType<typeof setInterval> | undefined;
  let watcher: IntersectionObserver | null = null;
  let seen = true;
  let inView = true;
  /** Since when the dropdown has been where it is; null while it is not. */
  let since: number | null = null;
  let at = { x: 0, y: 0 };
  /** The icon's place, looked for again only now and then. */
  let iconAt = { key: "", left: 0, when: 0 };
  const card = {
    show,
    remove,
    move,
    pick,
    setPassword,
    /** For tests; the page cannot reach it. */
    root: null as ShadowRoot | null,
    host: null as HTMLElement | null,
  };

  function mount(): void {
    host = document.createElement("zarkey-drop");
    for (const [name, value] of HOST_STYLE) {
      host.style.setProperty(name, value, "important");
    }
    // Or a site's "click outside closes it" would take these for one.
    for (const type of [
      "pointerdown",
      "mousedown",
      "pointerup",
      "mouseup",
      "click",
    ]) {
      host.addEventListener(type, (event) => event.stopPropagation());
    }
    const root = host.attachShadow({ mode: "closed" });
    const style = document.createElement("style");
    style.textContent = CSS;
    wrap = el("div", "zk-fill");
    wrap.dir = "ltr";
    live = el("div", "zk-live");
    live.setAttribute("role", "status");
    iconButton = el("button", "zk-in");
    iconButton.setAttribute("type", "button");
    iconButton.setAttribute("tabindex", "-1");
    iconButton.setAttribute("aria-label", "Zarkey");
    iconButton.setAttribute("aria-haspopup", "menu");
    iconButton.dataset.action = "toggle";
    iconButton.innerHTML = LOGO;
    panel = el("div", "zk-drop");
    wrap.append(live, iconButton, panel);
    // Focus stays in the page's box.
    for (const type of ["pointerdown", "mousedown"]) {
      wrap.addEventListener(type, (event) => event.preventDefault());
    }
    wrap.addEventListener("click", clicked);
    root.append(style, wrap);
    card.root = root;
    card.host = host;
    drawn = "";
    if (tracksVisibility()) {
      seen = false;
      watcher = new IntersectionObserver(
        (entries) => {
          seen = Boolean(
            (entries.at(-1) as { isVisible?: boolean } | undefined)?.isVisible,
          );
        },
        {
          threshold: [0, 0.5, 1],
          trackVisibility: true,
          delay: 100,
        } as IntersectionObserverInit,
      );
      watcher.observe(panel);
    }
  }

  function attach(box: HTMLInputElement): void {
    if (!host) {
      mount();
    }
    const node = host as HTMLElement;
    const parent = parentFor(box);
    if (node.parentNode === parent) {
      return;
    }
    parent.append(node);
    since = null;
    // Above the page. Moving a popover closes it, so it is opened again.
    if (typeof node.showPopover === "function") {
      node.setAttribute("popover", "manual");
      try {
        node.showPopover();
      } catch {
        // It is still drawn, by its z-index.
      }
    }
  }

  function counts(node: Element, point: { x: number; y: number }): boolean {
    const icon = node === iconButton;
    return (
      host !== null &&
      pickCounts({
        host,
        point,
        shownFor: icon ? null : since === null ? 0 : Date.now() - since,
        visible: icon || seen,
      })
    );
  }

  function choose(button: HTMLElement): void {
    const { action, phone, want } = button.dataset;
    switch (action) {
      case "fill":
        if (phone) {
          act({
            type: "fill",
            phoneId: phone,
            want: want === "code" ? "code" : "login",
          });
        }
        break;
      case "use":
        if (password) {
          act({ type: "use", password });
        }
        break;
      case "toggle":
      case "cancel":
      case "generate":
      case "hide":
        act({ type: action });
        break;
    }
  }

  function clicked(event: Event): void {
    const button = (event.target as Element).closest<HTMLButtonElement>(
      "button",
    );
    if (!trusted(event) || !button || button.disabled) {
      return;
    }
    const click = event as MouseEvent;
    // A screen reader's click has no point of its own.
    const point = click.detail
      ? { x: click.clientX, y: click.clientY }
      : centre(button);
    if (counts(button, point)) {
      choose(button);
    }
  }

  /** The rows that can be highlighted. None while waiting: Enter is the page's. */
  function items(): HTMLButtonElement[] {
    if (!shown?.open || shown.view.state.kind === "waiting") {
      return [];
    }
    return [...panel.querySelectorAll<HTMLButtonElement>("button")].filter(
      (button) => !button.disabled,
    );
  }

  function highlight(): void {
    const rows = items();
    for (const button of panel.querySelectorAll("button")) {
      button.classList.toggle("is-on", button === rows[active]);
    }
  }

  function label(button: HTMLElement): string {
    return button.getAttribute("aria-label") ?? button.textContent ?? "";
  }

  function move(step: 1 | -1): boolean {
    const rows = items();
    if (rows.length === 0) {
      return false;
    }
    active =
      active < 0
        ? step > 0
          ? 0
          : rows.length - 1
        : (active + step + rows.length) % rows.length;
    highlight();
    const row = rows[active];
    const list = row.closest<HTMLElement>(".zk-drop__phones");
    if (list) {
      // Not scrollIntoView, which would scroll the page too.
      list.scrollTop = Math.min(
        row.offsetTop,
        Math.max(
          list.scrollTop,
          row.offsetTop + row.offsetHeight - list.clientHeight,
        ),
      );
    }
    live.textContent = label(row);
    return true;
  }

  /** False when no row is highlighted, so the key is the page's. */
  function pick(): boolean {
    const row = items()[active];
    if (!row) {
      return false;
    }
    if (counts(row, centre(row))) {
      choose(row);
    }
    return true;
  }

  function button(
    className: string,
    action: string,
    text: string,
    iconName?: string,
  ): HTMLButtonElement {
    const node = el("button", className) as HTMLButtonElement;
    node.type = "button";
    node.tabIndex = -1;
    node.dataset.action = action;
    if (iconName) {
      node.append(svg(iconName), el("span", "", text));
    } else {
      node.textContent = text;
    }
    return node;
  }

  function ask(lead: Element, title: string, sub?: string): HTMLElement {
    const node = el("div", "zk-drop__ask");
    const text = el("div", "zk-drop__text");
    text.append(el("b", "", title));
    if (sub) {
      text.append(el("small", "", sub));
    }
    node.append(lead, text);
    return node;
  }

  function menu({ kind, view }: Shown): HTMLElement[] {
    const parts: HTMLElement[] = [];
    const state = view.state.kind === "ended" ? view.state : null;
    if (state) {
      const [iconName, title] =
        state.reason === "noanswer"
          ? ["clock", `No answer from ${state.phoneName}`]
          : state.reason === "denied"
            ? ["close", "Denied on the phone"]
            : ["alert", state.message];
      parts.push(ask(svg(iconName), title));
      live.textContent = title;
    }
    const item = (action: string, text: string, iconName: string) => {
      const node = button("zk-menu__item", action, text, iconName);
      node.setAttribute("role", "menuitem");
      return node;
    };
    if (kind === "new-password") {
      parts.push(item("generate", "Generate password", "dice"));
    }
    const list = el("div", "zk-drop__phones");
    list.setAttribute("role", "none");
    const wants: Want[] =
      kind === "login-or-code"
        ? ["login", "code"]
        : [kind === "code" ? "code" : "login"];
    const asks = wants.flatMap((want) =>
      view.phones.map((phone) => ({
        phone,
        want,
        // With both wants listed, only the one that was asked for is retried.
        again:
          phone.id === state?.phoneId &&
          (wants.length === 1 || want === state.want),
      })),
    );
    asks.sort((a, b) => Number(b.again) - Number(a.again));
    for (const { phone, want, again } of asks) {
      const node = item(
        "fill",
        again
          ? `Try ${phone.name} again`
          : want === "code"
            ? `Get code from ${phone.name}`
            : `Fill from ${phone.name}`,
        again ? "sync" : want === "code" ? "clock" : "phone",
      );
      node.dataset.phone = phone.id;
      node.dataset.want = want;
      node.disabled = view.busy;
      list.append(node);
    }
    const hide = button("zk-drop__hide", "hide", "Hide on this site");
    hide.setAttribute("role", "menuitem");
    parts.push(list, hide);
    return parts;
  }

  function waiting(
    state: Extract<DropView["state"], { kind: "waiting" }>,
  ): HTMLElement[] {
    const title = state.matched
      ? `Choose the ${state.want} on your phone`
      : `Tap ${state.number} on your phone`;
    live.textContent = title;
    return [
      ask(
        state.matched
          ? svg("phone")
          : el("div", "zk-drop__num", String(state.number)),
        title,
        state.phoneName,
      ),
      expiry(),
      button("zk-btn zk-btn--outlined", "cancel", "Cancel"),
    ];
  }

  function generated(): HTMLElement[] {
    const row = el("div", "zk-drop__pw");
    const again = button("zk-icon-btn", "generate", "");
    again.setAttribute("aria-label", "Regenerate");
    again.append(svg("sync"));
    row.append(el("code", "", password), again);
    live.textContent = "Use password";
    return [row, button("zk-btn zk-btn--filled", "use", "Use password")];
  }

  function draw(next: Shown): void {
    const { view } = next;
    const key = JSON.stringify([next.kind, view, password]);
    if (key === drawn) {
      return;
    }
    drawn = key;
    clearInterval(ticker);
    since = null;
    live.textContent = "";
    const isMenu = view.state.kind !== "waiting" && !password;
    panel.className = `zk-drop${isMenu ? "" : " zk-drop--panel"}`;
    panel.setAttribute("role", isMenu ? "menu" : "dialog");
    panel.setAttribute("aria-label", "Zarkey");
    panel.replaceChildren(
      ...(view.state.kind === "waiting"
        ? waiting(view.state)
        : password
          ? generated()
          : menu(next)),
    );
    // Use password is picked before Regenerate, which stands above it.
    const rows = items();
    active = rows.findIndex((row) =>
      password ? row.dataset.action === "use" : row.dataset.action !== "hide",
    );
    highlight();
    if (isMenu && !live.textContent && rows[active]) {
      live.textContent = label(rows[active]);
    }
    if (view.state.kind === "waiting") {
      const { deadline } = view.state;
      drawExpiry(panel, deadline);
      ticker = setInterval(() => drawExpiry(panel, deadline), 250);
    }
  }

  function set(node: HTMLElement, name: string, value: string): void {
    if (node.style.getPropertyValue(name) !== value) {
      node.style.setProperty(name, value);
    }
  }

  /** Puts the icon and the dropdown where the box is now. */
  function place(): void {
    if (!shown || !host) {
      return;
    }
    const { box, open } = shown;
    const r = box.getBoundingClientRect();
    const page = document.documentElement;
    const layout = page.getBoundingClientRect().width > 0;
    const width = page.clientWidth || window.innerWidth;
    const height = window.innerHeight;
    const style = getComputedStyle(box);
    const here =
      box.isConnected &&
      style.visibility !== "hidden" &&
      (!layout ||
        (r.width > 0 &&
          r.height > 0 &&
          r.bottom > 0 &&
          r.top < height &&
          r.right > 0 &&
          r.left < width));
    set(wrap, "display", here ? "block" : "none");
    if (!here) {
      since = null;
      if (inView) {
        inView = false;
        lost();
      }
      return;
    }
    inView = true;
    // Not zero when an ancestor's transform holds fixed elements.
    const origin = host.getBoundingClientRect();
    const put = (node: HTMLElement, x: number, y: number) => {
      set(node, "left", `${Math.round(x - origin.left)}px`);
      set(node, "top", `${Math.round(y - origin.top)}px`);
    };

    // Over a see-through box it would cover a digit the site drew.
    const bare =
      (layout && r.width < MIN_ICON_BOX) ||
      Number.parseFloat(style.opacity) === 0;
    set(iconButton, "display", bare ? "none" : "grid");
    if (!bare) {
      const key = `${r.left} ${r.top} ${r.width} ${r.height}`;
      if (key !== iconAt.key || Date.now() - iconAt.when > 500) {
        iconAt = { key, left: iconLeft(box, r, host), when: Date.now() };
      }
      put(iconButton, iconAt.left, r.top + (r.height - ICON_SIZE) / 2);
    }

    set(panel, "display", open ? "" : "none");
    if (!open) {
      since = null;
      return;
    }
    const wide = Math.min(
      Math.max(r.width, 280),
      360,
      Math.max(0, width - 2 * EDGE) || 360,
    );
    set(panel, "width", `${Math.round(wide)}px`);
    set(panel, "max-height", `${Math.max(0, height - 2 * EDGE)}px`);
    const tall = panel.offsetHeight;
    const x = Math.max(EDGE, Math.min(r.left, width - wide - EDGE));
    const below = r.bottom + GAP;
    const above = r.top - GAP - tall;
    const y = below + tall > height - EDGE && above >= EDGE ? above : below;
    put(panel, x, y);
    if (since === null || Math.abs(x - at.x) > 1 || Math.abs(y - at.y) > 1) {
      since = Date.now();
      at = { x, y };
    }
  }

  function follow(): void {
    place();
    frame = shown ? requestAnimationFrame(follow) : undefined;
  }

  function show(next: Shown): void {
    if (
      !next.open ||
      next.view.state.kind !== "menu" ||
      next.box !== shown?.box
    ) {
      // Dropped when its panel closes.
      password = "";
    }
    shown = next;
    attach(next.box);
    iconButton.setAttribute("aria-expanded", String(next.open));
    if (next.open) {
      draw(next);
    } else {
      clearInterval(ticker);
      panel.replaceChildren();
      live.textContent = "";
      drawn = "";
      active = -1;
    }
    place();
    frame ??= requestAnimationFrame(follow);
  }

  function setPassword(value: string): void {
    if (shown?.open && shown.view.state.kind === "menu") {
      password = value;
      draw(shown);
      place();
    }
  }

  function remove(): void {
    clearInterval(ticker);
    if (frame !== undefined) {
      cancelAnimationFrame(frame);
      frame = undefined;
    }
    watcher?.disconnect();
    watcher = null;
    host?.remove();
    host = null;
    shown = null;
    password = "";
    drawn = "";
    since = null;
    inView = true;
    seen = true;
    card.root = null;
    card.host = null;
  }

  return card;
}
