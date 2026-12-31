// The content script's work for login boxes: show the icon in the one being
// used and run its dropdown. It runs on every page, so it does nothing until a
// box gets focus.

import { createDropCard, type DropAction } from "./drop-card.ts";
import type {
  BoxKind,
  DropMessage,
  DropPassword,
  DropReply,
  DropUpdate,
  DropView,
} from "./drop-messages.ts";
import { boxKind } from "./page/box-kind.ts";

/** How soon after Tab focus must land to count as following it. */
const TAB_MS = 100;

function hasFocus(input: HTMLInputElement): boolean {
  return document.activeElement === input;
}

/** For a box in a shadow root the target is its host, which is no input. */
function target(event: Event): HTMLInputElement | null {
  return event.target instanceof HTMLInputElement ? event.target : null;
}

export function watchBoxes(
  trusted: (event: Event) => boolean = (event) => event.isTrusted,
) {
  let box: HTMLInputElement | null = null;
  let kind: BoxKind = "login";
  let view: DropView | null = null;
  let open = false;
  /** A click or Tab asked for the dropdown before there was anything to show. */
  let wantOpen = false;
  /** Escape was pressed: closed until the box is left or the icon clicked. */
  let escaped = false;
  let tabbed = Number.NEGATIVE_INFINITY;
  /** These go up when an answer still on its way is no longer wanted. */
  let turn = 0;
  /** For opening; typing cancels that, but the icon still has to show. */
  let opening = 0;
  let stopped = false;
  const swallowed = new Set<string>();

  const card = createDropCard(
    (action) => {
      void act(action);
    },
    () => {
      // A waiting panel is shown again when the box comes back.
      if (view?.state.kind !== "waiting") {
        close();
      }
    },
    trusted,
  );

  function reset(): void {
    turn += 1;
    opening += 1;
    box = null;
    view = null;
    open = false;
    wantOpen = false;
    escaped = false;
    card.remove();
  }

  async function ask<T>(message: DropMessage): Promise<T | null> {
    try {
      return (await chrome.runtime.sendMessage(message)) ?? null;
    } catch {
      // the extension was reloaded or removed
      reset();
      return null;
    }
  }

  function draw(): void {
    if (box && view && !stopped) {
      card.show({ box, kind, view, open });
    } else {
      card.remove();
    }
  }

  /** Takes away everything but a waiting panel, once the box is left. */
  function leave(): void {
    turn += 1;
    opening += 1;
    escaped = false;
    wantOpen = false;
    if (view?.state.kind === "waiting" && open) {
      return;
    }
    dismiss();
    open = false;
    box = null;
    card.remove();
  }

  /** The ended message goes with the dropdown that showed it. */
  function dismiss(): void {
    if (open && view?.state.kind === "ended") {
      view = { ...view, state: { kind: "menu" } };
      void ask({ type: "drop:dismiss" });
    }
  }

  function close(): void {
    opening += 1;
    wantOpen = false;
    dismiss();
    open = false;
    if (box && !hasFocus(box)) {
      leave();
    } else {
      draw();
    }
  }

  function apply(next: DropView | null, filled = false): void {
    view = next;
    if (!next || filled) {
      opening += 1;
      open = false;
      wantOpen = false;
    }
    if (box && !hasFocus(box) && next?.state.kind !== "waiting") {
      open = false;
      box = null;
    }
    draw();
  }

  async function openDrop(byIcon: boolean): Promise<void> {
    if (!box || open || (!byIcon && (escaped || box.value !== ""))) {
      return;
    }
    if (!view) {
      wantOpen = true;
      return;
    }
    wantOpen = false;
    opening += 1;
    const mine = opening;
    const reply = await ask<DropReply>({ type: "drop:open", box: kind });
    if (!reply || mine !== opening) {
      return;
    }
    open = reply.view !== null && !reply.filled;
    apply(reply.view, reply.filled);
  }

  /** `meant`: a Tab or click of the person's brought the focus. */
  async function enter(input: HTMLInputElement, meant: boolean): Promise<void> {
    if (input === box) {
      if (meant) {
        await openDrop(false);
      }
      return;
    }
    const found = boxKind(input);
    if (!found) {
      return;
    }
    // A waiting panel goes along to the box now in use.
    const carried = view?.state.kind === "waiting" && open;
    if (!carried) {
      dismiss();
      view = null;
      open = false;
      card.remove();
    }
    turn += 1;
    opening += 1;
    box = input;
    kind = found;
    escaped = false;
    wantOpen = meant;
    draw();
    const mine = turn;
    const reply = await ask<DropReply>({ type: "drop:box" });
    if (!reply || mine !== turn) {
      return;
    }
    const wanted = wantOpen;
    apply(reply.view);
    if (wanted) {
      await openDrop(false);
    }
  }

  async function act(action: DropAction): Promise<void> {
    if (action.type === "toggle") {
      if (open) {
        close();
      } else {
        escaped = false;
        await openDrop(true);
      }
      return;
    }
    const at = box;
    const mine = opening;
    if (action.type === "generate") {
      const reply = await ask<DropPassword | DropReply>({
        type: "drop:generate",
      });
      if (!reply) {
        return;
      }
      // Switched off, hidden or unpaired meanwhile: a view comes back instead.
      if ("view" in reply) {
        apply(reply.view);
      } else if (reply.password && mine === opening && open && box === at) {
        card.setPassword(reply.password);
      }
      return;
    }
    const reply = await ask<DropReply>(
      action.type === "fill"
        ? { type: "drop:fill", phoneId: action.phoneId, want: action.want }
        : action.type === "use"
          ? { type: "drop:use", password: action.password }
          : { type: `drop:${action.type}` },
    );
    // A fill moves focus to the box it writes before the answer comes.
    if (reply) {
      apply(reply.view, reply.filled);
    }
  }

  function onFocusIn(event: Event): void {
    const input = target(event);
    if (!input || !trusted(event)) {
      return;
    }
    const meant = Date.now() - tabbed < TAB_MS;
    tabbed = Number.NEGATIVE_INFINITY;
    void enter(input, meant);
  }

  function onFocusOut(event: Event): void {
    const input = target(event);
    if (!input || input !== box || !trusted(event)) {
      return;
    }
    // Later, because when only the window loses focus the box keeps it.
    setTimeout(() => {
      if (box === input && !hasFocus(input)) {
        leave();
      }
    }, 0);
  }

  function swallow(event: KeyboardEvent): void {
    event.preventDefault();
    event.stopImmediatePropagation();
    swallowed.add(event.key);
  }

  function onKeyDown(event: KeyboardEvent): void {
    if (!trusted(event)) {
      return;
    }
    // A held key must not pick a second time, nor reach the page after a pick.
    if (event.repeat && event.key === "Enter" && swallowed.has(event.key)) {
      swallow(event);
      return;
    }
    swallowed.delete(event.key);
    if (event.key === "Tab") {
      tabbed = Date.now();
      return;
    }
    if (
      !open ||
      !box ||
      target(event) !== box ||
      event.isComposing ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      event.shiftKey
    ) {
      return;
    }
    if (event.key === "Escape") {
      escaped = true;
      swallow(event);
      close();
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      if (card.move(event.key === "ArrowDown" ? 1 : -1)) {
        swallow(event);
      }
    } else if (event.key === "Enter" && !event.repeat && card.pick()) {
      swallow(event);
    }
  }

  /** The rest of a key taken from the page. */
  function onKeyRest(event: KeyboardEvent): void {
    if (trusted(event) && swallowed.has(event.key)) {
      event.preventDefault();
      event.stopImmediatePropagation();
      if (event.type === "keyup") {
        swallowed.delete(event.key);
      }
    }
  }

  const listeners = new AbortController();
  const capture = { capture: true, signal: listeners.signal };
  addEventListener("focusin", onFocusIn, capture);
  addEventListener("focusout", onFocusOut, capture);
  addEventListener("keydown", onKeyDown, capture);
  addEventListener("keypress", onKeyRest, capture);
  addEventListener("keyup", onKeyRest, capture);
  addEventListener(
    "click",
    (event) => {
      const input = target(event);
      // A box not yet known here may have had no kind when it got focus.
      if (input && trusted(event) && hasFocus(input)) {
        void enter(input, true);
      }
    },
    capture,
  );
  addEventListener(
    "input",
    (event) => {
      // Our own fill raises input events too, but not trusted ones.
      if (box && target(event) === box && trusted(event)) {
        wantOpen = false;
        opening += 1;
        if (open) {
          close();
        }
      }
    },
    capture,
  );
  addEventListener(
    "pageshow",
    (event) => {
      // Back from the back/forward cache: the view may have changed meanwhile.
      if ((event as PageTransitionEvent).persisted) {
        const now = document.activeElement;
        reset();
        if (now instanceof HTMLInputElement) {
          void enter(now, false);
        }
      }
    },
    capture,
  );
  chrome.runtime.onMessage.addListener((update: DropUpdate, sender) => {
    // Only the background sends these; a web page cannot.
    if (
      !stopped &&
      sender.id === chrome.runtime.id &&
      !sender.tab &&
      update.type === "drop:update"
    ) {
      apply(update.view, update.filled);
    }
    return false;
  });

  // The page may have put the cursor in a box before this script started.
  const first = document.activeElement;
  if (first instanceof HTMLInputElement) {
    void enter(first, false);
  }

  return {
    card,
    /** For tests, which watch many pages in one window. */
    stop(): void {
      stopped = true;
      listeners.abort();
      reset();
    },
  };
}
