// The content script's work: see a login being submitted, wait for the password
// field to go, and show the card. It runs on every page, so it does nothing
// until the user acts or the background has a card for this tab.

import { createCard } from "./save-card.ts";
import type { CardReply, CardUpdate, PageMessage } from "./save-messages.ts";
import {
  passwordOnShow,
  readSubmitted,
  rememberPasswords,
  submittedByClick,
  submittedByEnter,
} from "./submitted.ts";

/** How long no password field must be seen before the sign-in counts as through. */
export const SETTLE_MS = 1_000;
const CHECK_MS = 250;

export function watchPage(
  trusted: (event: Event) => boolean = (event) => event.isTrusted,
) {
  let submittedField: HTMLInputElement | null = null;
  let observer: MutationObserver | null = null;
  let checking: ReturnType<typeof setTimeout> | undefined;
  let expiry: ReturnType<typeof setTimeout> | undefined;
  let goneSince: number | null = null;

  const card = createCard((action, id) => {
    void ask({ type: `card:${action}`, id });
  }, trusted);

  async function ask(message: PageMessage): Promise<void> {
    let reply: CardReply | null | undefined;
    try {
      reply = await chrome.runtime.sendMessage(message);
    } catch {
      // the extension was reloaded or removed
      return;
    }
    if (reply) {
      apply(reply.card);
    }
  }

  function stopWaiting(): void {
    observer?.disconnect();
    observer = null;
    clearTimeout(checking);
    checking = undefined;
    goneSince = null;
    document.removeEventListener("transitionend", later, true);
    document.removeEventListener("animationend", later, true);
  }

  function check(): void {
    checking = undefined;
    if (passwordOnShow(submittedField)) {
      goneSince = null;
      return;
    }
    goneSince ??= Date.now();
    if (Date.now() - goneSince < SETTLE_MS) {
      later();
      return;
    }
    stopWaiting();
    void ask({ type: "card:show" });
  }

  /** At most one check at a time, however busy the page is. */
  function later(): void {
    checking ??= setTimeout(check, CHECK_MS);
  }

  function waitForSignIn(): void {
    if (!observer) {
      observer = new MutationObserver(later);
      observer.observe(document.documentElement, {
        subtree: true,
        childList: true,
        attributes: true,
      });
      document.addEventListener("transitionend", later, true);
      document.addEventListener("animationend", later, true);
    }
    later();
  }

  function apply(next: CardReply["card"]): void {
    clearTimeout(expiry);
    if (!next) {
      stopWaiting();
      card.remove();
      return;
    }
    if (next.state !== "waiting") {
      expiry = setTimeout(
        () => apply(null),
        Math.max(0, next.expires - Date.now()),
      );
    }
    if (next.shown) {
      stopWaiting();
      card.show(next);
    } else {
      card.remove();
      waitForSignIn();
    }
  }

  function submitted(form: HTMLFormElement | null): void {
    const login = readSubmitted(form);
    if (!login) {
      return;
    }
    if (login.field) {
      submittedField = login.field;
    }
    void ask({
      type: "card:submit",
      username: login.username,
      password: login.password,
    });
  }

  const listeners = new AbortController();
  const capture = { capture: true, signal: listeners.signal };
  // Before "show password" turns a field into text: it is noted while it still
  // says password.
  for (const type of ["focusin", "input", "pointerdown", "click"]) {
    addEventListener(type, rememberPasswords, capture);
  }
  rememberPasswords();
  addEventListener(
    "submit",
    (event) => {
      if (trusted(event) && event.target instanceof HTMLFormElement) {
        submitted(event.target);
      }
    },
    capture,
  );
  addEventListener(
    "keydown",
    (event) => {
      const box = event.target;
      if (
        trusted(event) &&
        event.key === "Enter" &&
        !event.isComposing &&
        box instanceof HTMLInputElement &&
        submittedByEnter(box)
      ) {
        submitted(box.form);
      }
    },
    capture,
  );
  addEventListener(
    "click",
    (event) => {
      if (trusted(event) && event.target instanceof Element) {
        const form = submittedByClick(event.target);
        if (form !== undefined) {
          submitted(form);
        }
      }
    },
    capture,
  );
  addEventListener(
    "pageshow",
    (event) => {
      // Back from the back/forward cache: the card may have changed meanwhile.
      if ((event as PageTransitionEvent).persisted) {
        void ask({ type: "card:ready" });
      }
    },
    capture,
  );
  chrome.runtime.onMessage.addListener((update: CardUpdate, sender) => {
    // Only the background sends these; a web page cannot.
    if (
      sender.id === chrome.runtime.id &&
      !sender.tab &&
      update.type === "card:update"
    ) {
      apply(update.card);
    }
    return false;
  });
  void ask({ type: "card:ready" });
  return {
    card,
    /** For tests, which watch many pages in one window. */
    stop(): void {
      listeners.abort();
      apply(null);
    },
  };
}
