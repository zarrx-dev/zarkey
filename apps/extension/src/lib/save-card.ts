// The card on a web page. It sits in a closed shadow root, so the page's script
// cannot read it and the page's styles do not reach it. It never gets a password.

import { icon } from "../entrypoints/popup/icons.ts";
import { REQUEST_LIFETIME_MS } from "./config.ts";
import { letters } from "./letters.ts";
import type { CardMessage, CardView } from "./save-messages.ts";

type CardAction = "save" | "close" | "never" | "cancel";

/** How long "Saved to Zarkey" stays. */
export const SAVED_SHOWN_MS = 3_000;

const CSS = `
.zk-save {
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
  --zk-disabled-fg: rgba(15, 42, 46, 0.4);
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  gap: 14px;
  max-height: calc(100vh - 32px);
  overflow-y: auto;
  padding: 8px 16px 16px;
  border-radius: 16px;
  background: var(--zk-surface);
  color: var(--zk-on-surface);
  box-shadow: 0 10px 28px -8px rgba(10, 29, 32, 0.5);
  font: 400 16px / 1.3 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
  text-align: left;
}
@media (prefers-color-scheme: dark) {
  .zk-save {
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
    --zk-disabled-fg: rgba(255, 255, 255, 0.4);
  }
}
@media (prefers-reduced-motion: no-preference) {
  .zk-save { animation: zk-in 0.2s ease-out; }
}
@keyframes zk-in {
  from { opacity: 0; transform: translateY(-8px); }
}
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
}
.zk-save__head {
  flex: none;
  display: flex;
  align-items: center;
  gap: 10px;
  min-height: 48px;
  margin-right: -8px;
  font-size: 18px;
  font-weight: 600;
}
.zk-save__title { flex: 1; min-width: 0; overflow-wrap: anywhere; }
.zk-icon-btn {
  width: 48px;
  height: 48px;
  border-radius: 50%;
  display: grid;
  place-items: center;
  flex: none;
  color: var(--zk-on-surface-variant);
}
.zk-icon-btn:hover { background: var(--zk-surface-container); }
.zk-site-tile {
  width: 40px;
  height: 40px;
  border-radius: 12px;
  display: grid;
  place-items: center;
  flex: none;
  background: var(--zk-primary-container);
  color: var(--zk-on-primary-container);
  font: 500 15px / 1 ui-monospace, monospace;
  letter-spacing: -0.02em;
}
.zk-site-tile .zk-i { width: 22px; height: 22px; stroke-width: 1.8; }
.zk-save__head .zk-site-tile { width: 32px; height: 32px; border-radius: 8px; }
.zk-save__head .zk-site-tile .zk-i { width: 18px; height: 18px; }
.zk-row {
  flex: none;
  display: flex;
  align-items: center;
  gap: 14px;
  min-height: 60px;
  padding: 6px 16px;
  border-radius: 12px;
  background: var(--zk-surface-container);
}
.zk-row__text { flex: 1; min-width: 0; }
.zk-row__title, .zk-row__sub {
  display: block;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.zk-row__title { font-size: 16px; font-weight: 500; line-height: 1.25; }
.zk-row__sub {
  margin-top: 1px;
  font-size: 13.5px;
  line-height: 1.25;
  color: var(--zk-on-surface-variant);
}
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
}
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
}
.zk-phone-pick { position: relative; flex: none; }
.zk-phone-pick__btn {
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
  min-height: 44px;
  padding: 0 12px;
  border-radius: 12px;
  background: var(--zk-surface-container);
  font-size: 15px;
  font-weight: 500;
  text-align: left;
}
.zk-phone-pick__btn .zk-i { width: 20px; height: 20px; color: var(--zk-on-surface-variant); }
.zk-phone-pick__btn > span {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.zk-phone-pick__btn .zk-phone-pick__caret { width: 18px; height: 18px; transform: rotate(90deg); }
/* Over the card and the page, so nothing moves; many phones scroll inside. */
.zk-menu {
  position: absolute;
  top: calc(100% + 4px);
  left: 0;
  right: 0;
  z-index: 1;
  max-height: clamp(96px, calc(100vh - 224px), 228px);
  overflow-y: auto;
  overscroll-behavior: contain;
  padding: 4px;
  border-radius: 12px;
  background: var(--zk-surface-high);
  box-shadow: 0 10px 28px -8px rgba(10, 29, 32, 0.5);
}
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
.zk-menu__item.is-on .zk-i { color: var(--zk-on-primary-container); }
.zk-live {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}
`;

/** Set inline and as important, so no page style can move or hide the card. */
const HOST_STYLE: [string, string][] = [
  ["all", "initial"],
  ["display", "block"],
  ["position", "fixed"],
  ["top", "16px"],
  ["right", "16px"],
  ["width", "min(360px, calc(100vw - 32px))"],
  ["z-index", "2147483647"],
];

export interface Card {
  show(view: CardView): void;
  remove(): void;
  /** For tests; the page cannot reach it. */
  root: ShadowRoot | null;
}

/**
 * A card that reports real clicks only. `trusted` is how that is told apart
 * from an event a script made.
 */
export function createCard(
  act: (message: CardMessage) => void,
  trusted: (event: Event) => boolean = (event) => event.isTrusted,
): Card {
  let host: HTMLElement | null = null;
  let live: HTMLElement;
  let box: HTMLElement;
  let view: CardView | null = null;
  let drawn = "";
  let ticker: ReturnType<typeof setInterval> | undefined;
  let closer: ReturnType<typeof setTimeout> | undefined;
  /** Ends the listeners of the open phone menu; null when it is closed. */
  let menu: AbortController | null = null;
  const card: Card = { show, remove, root: null };

  function picker(): HTMLElement | null {
    return box.querySelector(".zk-phone-pick__btn");
  }

  function closeMenu(): void {
    if (!menu) {
      return;
    }
    menu.abort();
    menu = null;
    box.querySelector(".zk-menu")?.remove();
    box.style.overflow = "";
    picker()?.setAttribute("aria-expanded", "false");
  }

  function openMenu(button: HTMLElement, shown: CardView): void {
    const list = el("div", "zk-menu");
    list.setAttribute("role", "menu");
    list.setAttribute("aria-label", "Phones");
    for (const phone of shown.phones) {
      const on = phone.id === shown.phoneId;
      const item = el("button", `zk-menu__item${on ? " is-on" : ""}`);
      item.setAttribute("type", "button");
      item.setAttribute("role", "menuitemradio");
      item.setAttribute("aria-checked", String(on));
      item.dataset.phone = phone.id;
      item.append(svg("phone"), el("span", "", phone.name));
      if (on) {
        const check = svg("check");
        check.classList.add("zk-menu__check");
        item.append(check);
      }
      list.append(item);
    }
    // Lets the menu reach past the card. A card that already scrolls keeps
    // its scrolling, or it would change.
    if (box.scrollHeight <= box.clientHeight) {
      box.style.overflow = "visible";
    }
    button.after(list);
    button.setAttribute("aria-expanded", "true");
    menu = new AbortController();
    const capture = { capture: true, signal: menu.signal };
    addEventListener("click", outside, capture);
    addEventListener("keydown", menuKey, capture);
    list.querySelector<HTMLElement>(".is-on")?.focus();
  }

  /** A click on the page; clicks in the card are the card's own. */
  function outside(event: Event): void {
    if (trusted(event) && host && !event.composedPath().includes(host)) {
      closeMenu();
    }
  }

  function menuKey(event: KeyboardEvent): void {
    if (!trusted(event) || !host) {
      return;
    }
    // A key pressed on the page leaves focus where it is.
    if (!event.composedPath().includes(host)) {
      if (event.key === "Escape") {
        closeMenu();
      }
      return;
    }
    if (event.key === "Escape" || event.key === "Tab") {
      if (event.key === "Escape") {
        event.preventDefault();
        // Or the card would close too.
        event.stopPropagation();
      }
      // Tab then goes on from the picker.
      picker()?.focus();
      closeMenu();
    } else if (["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) {
      event.preventDefault();
      const items = [...box.querySelectorAll<HTMLElement>(".zk-menu__item")];
      const at = items.indexOf(card.root?.activeElement as HTMLElement);
      const to =
        event.key === "Home"
          ? 0
          : event.key === "End"
            ? items.length - 1
            : (at + (event.key === "ArrowDown" ? 1 : -1) + items.length) %
              items.length;
      items[to]?.focus();
    }
  }

  function mount(): ShadowRoot {
    host = document.createElement("zarkey-save-card");
    for (const [name, value] of HOST_STYLE) {
      host.style.setProperty(name, value, "important");
    }
    const root = host.attachShadow({ mode: "closed" });
    const style = document.createElement("style");
    style.textContent = CSS;
    live = document.createElement("div");
    live.className = "zk-live";
    live.setAttribute("role", "status");
    box = document.createElement("div");
    box.className = "zk-save";
    box.dir = "ltr";
    box.setAttribute("role", "dialog");
    box.addEventListener("click", (event) => {
      if (!trusted(event) || !view) {
        return;
      }
      const button = (event.target as Element).closest<HTMLElement>("button");
      if (button?.classList.contains("zk-phone-pick__btn")) {
        if (menu) {
          closeMenu();
        } else {
          openMenu(button, view);
        }
        return;
      }
      closeMenu();
      const { action, phone } = button?.dataset ?? {};
      if (phone) {
        picker()?.focus();
        act({ type: "card:phone", id: view.id, phoneId: phone });
      } else if (action) {
        act({ type: `card:${action as CardAction}`, id: view.id });
      }
    });
    box.addEventListener("keydown", (event) => {
      if (
        trusted(event) &&
        event.key === "Escape" &&
        view &&
        view.state !== "waiting"
      ) {
        act({ type: "card:close", id: view.id });
      }
    });
    root.append(style, live, box);
    // On the root element: a transform on the body would move a fixed box.
    document.documentElement.append(host);
    card.root = root;
    return root;
  }

  function el(tag: string, className: string, text = ""): HTMLElement {
    const node = document.createElement(tag);
    node.className = className;
    node.textContent = text;
    return node;
  }

  function svg(name: string): Element {
    const holder = document.createElement("span");
    holder.innerHTML = icon(name);
    return holder.firstElementChild as Element;
  }

  function button(
    action: CardAction,
    label: string,
    variant: "filled" | "outlined" | "text",
    disabled = false,
  ): HTMLElement {
    const node = el("button", `zk-btn zk-btn--${variant}`, label);
    node.setAttribute("type", "button");
    node.dataset.action = action;
    (node as HTMLButtonElement).disabled = disabled;
    return node;
  }

  function head(lead: Element, title: string, closable: boolean): HTMLElement {
    const node = el("div", "zk-save__head");
    node.append(lead, el("span", "zk-save__title", title));
    if (closable) {
      const close = el("button", "zk-icon-btn");
      close.setAttribute("type", "button");
      close.setAttribute("aria-label", "Close");
      close.dataset.action = "close";
      close.append(svg("close"));
      node.append(close);
    }
    return node;
  }

  function tile(name: string): HTMLElement {
    const node = el("span", "zk-site-tile");
    node.append(svg(name));
    return node;
  }

  function row(shown: CardView): HTMLElement {
    const node = el("div", "zk-row");
    const lead = shown.username
      ? el("span", "zk-site-tile", letters(shown.username))
      : tile("key");
    const text = el("span", "zk-row__text");
    text.append(
      el("span", "zk-row__title", shown.username || "New password"),
      el("span", "zk-row__sub", shown.host),
    );
    node.append(lead, text);
    return node;
  }

  /** Only there when the background sent phones to choose from. */
  function phonePick(shown: CardView): HTMLElement[] {
    const chosen = shown.phones.find((p) => p.id === shown.phoneId);
    if (!chosen) {
      return [];
    }
    const node = el("div", "zk-phone-pick");
    const button = el("button", "zk-phone-pick__btn");
    button.setAttribute("type", "button");
    button.setAttribute("aria-label", "Choose phone");
    button.setAttribute("aria-haspopup", "menu");
    button.setAttribute("aria-expanded", "false");
    const caret = svg("chevron");
    caret.classList.add("zk-phone-pick__caret");
    button.append(svg("phone"), el("span", "", chosen.name), caret);
    node.append(button);
    return [node];
  }

  function expiry(): HTMLElement {
    const node = el("div", "zk-expiry");
    const track = el("span", "zk-expiry__track");
    track.append(el("i", ""));
    node.append(svg("clock"), el("span", "", "Expires in"), track, el("b", ""));
    return node;
  }

  function title(shown: CardView): string {
    switch (shown.state) {
      case "offer":
        return "Save to Zarkey?";
      case "waiting":
        return `Confirm on ${shown.phoneName}`;
      case "saved":
        return "Saved to Zarkey";
      case "denied":
        return "Not saved";
      case "noanswer":
        return `No answer from ${shown.phoneName}`;
    }
  }

  function parts(shown: CardView): HTMLElement[] {
    const name = title(shown);
    switch (shown.state) {
      case "offer":
        return [
          head(tile("key"), name, true),
          row(shown),
          ...phonePick(shown),
          button("save", "Save", "filled", shown.busy),
          ...(shown.generated
            ? []
            : [button("never", "Never for this site", "text")]),
        ];
      case "waiting":
        return [
          head(tile("phone"), name, false),
          row(shown),
          expiry(),
          button("cancel", "Cancel", "outlined"),
        ];
      case "saved":
        return [head(svg("check"), name, true)];
      case "denied":
        return [head(svg("close"), name, true)];
      case "noanswer":
        return [
          head(svg("clock"), name, true),
          ...phonePick(shown),
          button("save", "Try again", "filled", shown.busy),
        ];
    }
  }

  function tick(): void {
    const left = Math.max(0, (view?.deadline ?? 0) - Date.now());
    const bar = box.querySelector<HTMLElement>(".zk-expiry__track i");
    const time = box.querySelector(".zk-expiry b");
    const seconds = Math.ceil(left / 1000);
    if (bar && time) {
      bar.style.width = `${Math.round((100 * left) / REQUEST_LIFETIME_MS)}%`;
      time.textContent = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
    }
  }

  function show(next: CardView): void {
    view = next;
    const { expires: _expires, shown: _shown, ...looks } = next;
    const key = JSON.stringify(looks);
    if (host?.isConnected && key === drawn) {
      return;
    }
    clearInterval(ticker);
    clearTimeout(closer);
    const root = host?.isConnected ? (card.root as ShadowRoot) : mount();
    // Focus stays in the card only if it already was there, and on the picker
    // if it was on that or its menu.
    const focused = root.activeElement;
    const onPicker = focused?.closest(".zk-phone-pick") != null;
    closeMenu();
    drawn = key;
    box.setAttribute("aria-label", title(next));
    box.replaceChildren(...parts(next));
    live.textContent = title(next);
    if (focused) {
      const to =
        (onPicker && picker()) ||
        box.querySelector<HTMLElement>("button:not(:disabled)");
      to?.focus();
    }
    if (next.state === "waiting") {
      tick();
      ticker = setInterval(tick, 250);
    } else if (next.state === "saved") {
      closer = setTimeout(
        () => act({ type: "card:close", id: next.id }),
        SAVED_SHOWN_MS,
      );
    }
  }

  function remove(): void {
    clearInterval(ticker);
    clearTimeout(closer);
    closeMenu();
    host?.remove();
    host = null;
    view = null;
    drawn = "";
    card.root = null;
  }

  return card;
}
