import QRCode from "qrcode";
import { IS_DEV, REQUEST_LIFETIME_MS } from "../../lib/config.ts";
import { removeHidden, setShowChosen } from "../../lib/drop-settings.ts";
import {
  GENERATOR_KEY,
  loadOptions,
  saveOptions,
} from "../../lib/generator-options.ts";
import { letters } from "../../lib/letters.ts";
import { type PageProbe, send, type View } from "../../lib/messages.ts";
import type { PendingSummary } from "../../lib/pending.ts";
import {
  relayHost,
  resetRelayUrl,
  saveRelay,
} from "../../lib/relay-setting.ts";
import { removeNever, setOfferChosen } from "../../lib/save-settings.ts";
import { SITE_MATCHES } from "../../lib/site-matches.ts";
import {
  cleanName,
  isOneShot,
  MAX_NAME_LENGTH,
  type PopupState,
} from "../../lib/state.ts";
import { type Generator, mountGenerator } from "./generator-view.ts";
import { guideArt } from "./guide-art.ts";
import { icon } from "./icons.ts";
import "./style.css";

const app = document.getElementById("app") as HTMLElement;

let current: View = {
  state: { kind: "idle" },
  relayUrl: "",
  pairedRelayUrl: null,
  phones: [],
  currentPhoneId: null,
  qr: null,
  busy: false,
  pending: [],
  offerSave: false,
  neverSave: [],
  showInBoxes: false,
  hiddenOn: [],
};
/** The one-shot result this popup already showed: kept until the user acts, since the background resets it to idle. */
let shownResult: View | null = null;
let page: PageProbe | null = null;
/** The phone menu in the head. */
let menuOpen = false;
let screen:
  | "home"
  | "settings"
  | "never"
  | "hidden"
  | "relay"
  | "generator"
  | "pending" = "home";
/** The generator on show, while its screen is up. */
let generator: Generator | null = null;
/** The pending login whose Discard is being asked about. */
let discarding: string | null = null;
/** The markup last drawn, so an unchanged waiting screen keeps its animation. */
let painted = "";
/** The relay address being typed, the error under it, and whether it is being checked. */
let relayDraft = "";
let relayError: string | null = null;
let relayChecking = false;
/** The phone being renamed, and the text typed so far. */
let editingId: string | null = null;
let draft = "";
/** How many phones there were when "Pair another phone" was pressed; set while that pairing runs. */
let pairFrom: number | null = null;
let pairStarting = false;
/** A selector to focus after the next render. */
let pendingFocus: string | null = null;
let ticker: number | undefined;

function esc(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function host(origin: string): string {
  try {
    return new URL(origin).host;
  } catch {
    return origin;
  }
}

function button(
  action: string,
  label: string,
  variant: "filled" | "tonal" | "outlined",
  opts: {
    icon?: string;
    id?: string;
    large?: boolean;
    disabled?: boolean;
    busy?: boolean;
  } = {},
): string {
  const lead = opts.busy
    ? icon("spinner").replace('class="zk-i"', 'class="zk-i zk-spin"')
    : opts.icon
      ? icon(opts.icon)
      : "";
  return `<button class="zk-btn zk-btn--${variant} zk-btn--full${opts.large ? " zk-btn--lg" : ""}" data-action="${action}"${opts.id ? ` data-id="${esc(opts.id)}"` : ""}${opts.disabled || opts.busy ? " disabled" : ""}>${lead}${esc(label)}</button>`;
}

function relayLine(): string {
  return `<span class="zk-relay-line"><button data-action="relay" aria-label="Relay address">${icon("link")}<span>${esc(relayHost(current.relayUrl))}</span></button></span>`;
}

function relayView(): string {
  const error = relayError
    ? `<p class="zk-tf__err" id="relay-error" role="alert">${esc(relayError)}</p>`
    : "";
  return `<div class="zk-popup__head zk-popup__head--back"><button class="zk-icon-btn" data-action="back" aria-label="Back">${icon("back")}</button>Relay</div><div class="zk-popup__body zk-popup__body--list zk-popup__body--form"><div><label class="zk-tf${relayError ? " is-error" : ""}"><span class="zk-tf__text"><span class="zk-tf__label">Relay address</span><input class="zk-tf__input" id="relay" type="text" inputmode="url" autocomplete="off" autocapitalize="off" spellcheck="false" value="${esc(relayDraft)}"${relayError ? ' aria-invalid="true" aria-describedby="relay-error"' : ""}${relayChecking ? " disabled" : ""}></span></label>${error}</div>${button("relay-save", relayChecking ? "Checking" : "Save", "filled", { large: true, busy: relayChecking })}${button("relay-reset", "Reset", "outlined", { disabled: relayChecking })}</div>`;
}

function result(
  state: "ok" | "denied" | "expired" | "info" | "failed",
  title: string,
  text?: string,
): string {
  const icons = {
    ok: "check",
    denied: "close",
    expired: "clock",
    info: "info",
    failed: "alert",
  };
  return `<div class="zk-result" data-state="${state}"><span class="zk-result__icon">${icon(icons[state])}</span><div><h2 class="zk-result__title">${esc(title)}</h2>${text ? `<p class="zk-result__text">${esc(text)}</p>` : ""}</div></div>`;
}

/** A picker where the phone can be changed, else plain text: `asked` is the phone a request went to. */
function headPhone(asked?: string): string {
  const { phones, currentPhoneId } = current;
  const chosen = phones.find((p) => p.id === currentPhoneId) ?? phones[0];
  if (!chosen) {
    return "";
  }
  const several = phones.length > 1;
  if (asked !== undefined || !several) {
    // With several phones the hidden arrow keeps its space, so nothing moves.
    const slot = several
      ? '<i class="zk-popup__slot" aria-hidden="true"></i>'
      : "";
    return `<div class="zk-popup__phone">${icon("phone")}<span>${esc(asked ?? chosen.name)}</span>${slot}</div>`;
  }
  const items = phones
    .map((p) => {
      const on = p.id === chosen.id;
      return `<button class="zk-menu__item${on ? " is-on" : ""}" role="menuitemradio" aria-checked="${on}" data-action="select" data-id="${esc(p.id)}">${icon("phone")}<span>${esc(p.name)}</span>${on ? icon("check").replace('class="zk-i"', 'class="zk-i zk-menu__check"') : ""}</button>`;
    })
    .join("");
  return `<button class="zk-popup__phone" data-action="menu" aria-label="Choose phone" aria-haspopup="menu" aria-expanded="${menuOpen}">${icon("phone")}<span>${esc(chosen.name)}</span>${icon("chevron").replace('class="zk-i"', 'class="zk-i zk-popup__caret"')}</button>${menuOpen ? `<div class="zk-menu" role="menu" aria-label="Phones">${items}</div>` : ""}`;
}

/** The right end of the head: the phone, then Settings, which is off while a request waits. */
function headEnd(asked?: string): string {
  const phone = headPhone(asked);
  return (
    phone &&
    `<div class="zk-popup__end">${phone}<button class="zk-icon-btn" data-action="settings" aria-label="Settings"${asked === undefined ? "" : " disabled"}>${icon("settings")}</button></div>`
  );
}

function shell(body: string, end = ""): string {
  return `<div class="zk-popup__head"><span class="zk-site-tile">${icon("key")}</span>Zarkey${end}</div><div class="zk-popup__body">${body}</div>`;
}

function settingsRow(p: { id: string; name: string }): string {
  const id = esc(p.id);
  const lead = icon("phone").replace(
    'class="zk-i"',
    'class="zk-i zk-srow__icon"',
  );
  if (p.id === editingId) {
    const bad = cleanName(draft) === null;
    return `<div class="zk-srow">${lead}<span class="zk-row__text"><input class="zk-srow__field" id="rename" type="text" maxlength="${MAX_NAME_LENGTH}" autocomplete="off" spellcheck="false" aria-label="Phone name" value="${esc(draft)}"></span><span class="zk-srow__acts"><button class="zk-icon-btn" data-action="save" aria-label="Save"${bad ? " disabled" : ""}>${icon("check")}</button><button class="zk-icon-btn" data-action="cancel-rename" aria-label="Cancel">${icon("close")}</button></span></div>`;
  }
  const name = esc(p.name);
  return `<div class="zk-srow">${lead}<span class="zk-row__text"><span class="zk-row__title" title="${name}">${name}</span></span><button class="zk-icon-btn zk-srow__rename" data-action="rename" data-id="${id}" aria-label="Rename ${name}">${icon("edit")}</button><span class="zk-srow__action"><button class="zk-btn zk-btn--tonal zk-btn--small" data-action="unpair" data-id="${id}" aria-label="Unpair ${name}">Unpair</button></span></div>`;
}

function versionLabel(): string {
  const manifest = chrome.runtime.getManifest();
  return manifest.version_name ?? manifest.version;
}

/** The relay the existing pairings use; read only, since changing it means pairing again. */
function pairedRelayRow(): string {
  if (!current.pairedRelayUrl) {
    return "";
  }
  const lead = icon("link").replace(
    'class="zk-i"',
    'class="zk-i zk-srow__icon"',
  );
  return `<div><div class="zk-srow">${lead}<span class="zk-row__text"><span class="zk-row__title">Relay</span><span class="zk-srow__value">${esc(relayHost(current.pairedRelayUrl))}</span></span></div></div>`;
}

/** A switch for something on web pages, and the row to the sites it skips. */
function siteRows(opts: {
  action: string;
  icon: string;
  label: string;
  on: boolean;
  list: { screen: "never" | "hidden"; label: string; sites: string[] };
}): string {
  const lead = (name: string) =>
    icon(name).replace('class="zk-i"', 'class="zk-i zk-srow__icon"');
  const chevron = icon("chevron").replace(
    'class="zk-i"',
    'class="zk-i zk-srow__chev"',
  );
  const { list } = opts;
  const count = list.sites.length;
  const row = count
    ? `<button class="zk-srow" data-action="${list.screen}">${lead("globe")}<span class="zk-row__text"><span class="zk-row__title">${list.label}</span></span><span class="zk-srow__trail">${count}</span>${chevron}</button>`
    : "";
  return `<div class="zk-popup__save"><button class="zk-swrow zk-swrow--setting" role="switch" aria-checked="${opts.on}" data-action="${opts.action}">${lead(opts.icon)}<span class="zk-row__text"><span class="zk-row__title">${opts.label}</span></span><span class="zk-sw" aria-hidden="true"><i></i></span></button>${row}</div>`;
}

function settingsView(): string {
  const boxes = siteRows({
    action: "show-boxes",
    icon: "edit",
    label: "Show in login boxes",
    on: current.showInBoxes,
    list: { screen: "hidden", label: "Hidden on", sites: current.hiddenOn },
  });
  const save = siteRows({
    action: "offer-save",
    icon: "download",
    label: "Offer to save logins",
    on: current.offerSave,
    list: { screen: "never", label: "Never save on", sites: current.neverSave },
  });
  return `<div class="zk-popup__head zk-popup__head--back"><button class="zk-icon-btn" data-action="back" aria-label="Back">${icon("back")}</button>Settings</div><div class="zk-popup__body zk-popup__body--list"><div>${current.phones.map(settingsRow).join("")}</div>${button("pair", "Pair another phone", "outlined", { icon: "plus" })}${boxes}${save}${pairedRelayRow()}<p class="zk-popup__version">Zarkey ${esc(versionLabel())}</p></div>`;
}

/** A list of sites, each with Remove. */
function sitesView(title: string, sites: string[], remove: string): string {
  const lead = icon("globe").replace(
    'class="zk-i"',
    'class="zk-i zk-srow__icon"',
  );
  const rows = sites
    .map((site) => {
      const name = esc(site);
      return `<div class="zk-srow">${lead}<span class="zk-row__text"><span class="zk-row__title" title="${name}">${name}</span></span><span class="zk-srow__action"><button class="zk-btn zk-btn--tonal zk-btn--small" data-action="${remove}" data-id="${name}" aria-label="Remove ${name}">Remove</button></span></div>`;
    })
    .join("");
  return `${backHead(title)}<div class="zk-popup__body zk-popup__body--list zk-popup__body--pending"><div>${rows}</div></div>`;
}

function chip(name: string, label: string): string {
  return `<span class="zk-chip">${icon(name)}<span>${esc(label)}</span></span>`;
}

/** A site too long is cut at its start; the inner box keeps host:port and IPs in order. */
function siteChip(name: string, label: string): string {
  return `<span class="zk-chip zk-popup__site">${icon(name)}<span><bdi dir="ltr">${esc(label)}</bdi></span></span>`;
}

function waitingBody(state: Extract<PopupState, { kind: "waiting" }>): string {
  const site = host(state.origin);
  const expiry = `<div class="zk-expiry">${icon("clock")}<span>Expires in</span><span class="zk-expiry__track"><i id="bar"></i></span><b id="time"></b></div>${button("cancel", "Cancel", "outlined")}`;
  if (state.want === "save") {
    return `<span class="zk-site-tile zk-site-tile--xl">${icon("phone")}</span><h2 class="zk-popup__title">${esc(`Confirm on ${state.phoneName}`)}</h2>${chip("download", `Save login for ${site}`)}${expiry}`;
  }
  const code = state.want === "code";
  const asked = code
    ? siteChip("key", `Code for ${site}`)
    : siteChip("globe", site);
  const stage = state.matched
    ? guideArt()
    : `<div class="zk-popup__number">${state.number}</div>`;
  const title = state.matched
    ? `Choose the ${code ? "code" : "login"} on your phone`
    : `Tap ${state.number} on your phone`;
  return `<div class="zk-popup__stage">${stage}</div><h2 class="zk-popup__title">${title}</h2>${asked}${expiry}`;
}

/** The "Not saved yet" row on the home screens. */
function pendingRow(): string {
  const count = current.pending.length;
  if (count === 0) {
    return "";
  }
  const lead = icon("download").replace(
    'class="zk-i"',
    'class="zk-i zk-srow__icon"',
  );
  const chevron = icon("chevron").replace(
    'class="zk-i"',
    'class="zk-i zk-srow__chev"',
  );
  return `<div class="zk-popup__row"><button class="zk-srow" data-action="pending">${lead}<span class="zk-row__text"><span class="zk-row__title">Not saved yet</span></span><span class="zk-srow__trail">${count}</span>${chevron}</button></div>`;
}

function smallButton(
  action: string,
  id: string,
  label: string,
  variant: "filled" | "tonal" | "text",
  disabled = false,
): string {
  return `<button class="zk-btn zk-btn--${variant} zk-btn--small" data-action="${action}" data-id="${esc(id)}"${disabled ? " disabled" : ""}>${label}</button>`;
}

function pendingItem(item: PendingSummary): string {
  const title = item.username || "New password";
  const tile = item.username ? esc(letters(item.username)) : icon("key");
  const save = current.phones.length
    ? smallButton("save-item", item.id, "Save", "filled", current.busy)
    : "";
  const acts =
    discarding === item.id
      ? `<p class="zk-pending__ask">Discard this password?</p><div class="zk-pending__acts">${smallButton("keep", item.id, "Keep", "tonal")}${smallButton("discard", item.id, "Discard", "text")}</div>`
      : `<div class="zk-pending__acts">${save}${smallButton("copy", item.id, "Copy", "tonal")}${smallButton("discard-ask", item.id, "Discard", "text")}</div>`;
  return `<div class="zk-pending"><div class="zk-row--card"><span class="zk-site-tile zk-site-tile--letters">${tile}</span><span class="zk-row__text"><span class="zk-row__title">${esc(title)}</span><span class="zk-row__sub">${esc(host(item.origin))}</span></span></div>${acts}</div>`;
}

function backHead(title: string, end = ""): string {
  return `<div class="zk-popup__head zk-popup__head--back"><button class="zk-icon-btn" data-action="back" aria-label="Back">${icon("back")}</button>${title}${end}</div>`;
}

function pendingView(): string {
  return `${backHead("Not saved yet", headEnd())}<div class="zk-popup__body zk-popup__body--list zk-popup__body--pending">${current.pending.map(pendingItem).join("")}</div>`;
}

/** Draws the generator once; after that it updates itself. */
async function showGenerator(): Promise<void> {
  const options = await loadOptions();
  if (screen !== "generator" || generator) {
    return;
  }
  app.innerHTML = `${backHead("Generate password")}<div class="zk-popup__body zk-popup__body--list zk-popup__body--gen" id="generator"></div>`;
  painted = "";
  generator = mountGenerator(
    document.getElementById("generator") as HTMLElement,
    options,
    (next) => {
      void saveOptions(next);
    },
  );
  app.querySelector<HTMLElement>('[data-action="back"]')?.focus();
}

function fmt(seconds: number): string {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

type Typing = { id: string; start: number; end: number };

/** Where the cursor is when a text box has focus, so a redraw can put it back. */
function typingCursor(): Typing | null {
  const active = document.activeElement;
  if (
    !(active instanceof HTMLInputElement) ||
    (active.id !== "rename" && active.id !== "relay")
  ) {
    return null;
  }
  const end = active.value.length;
  return {
    id: active.id,
    start: active.selectionStart ?? end,
    end: active.selectionEnd ?? end,
  };
}

/** Puts focus back after the markup was replaced. */
function restoreFocus(typing: Typing | null): void {
  const input = typing
    ? (document.getElementById(typing.id) as HTMLInputElement | null)
    : pendingFocus?.startsWith("#")
      ? (app.querySelector(pendingFocus) as HTMLInputElement | null)
      : null;
  if (input) {
    input.focus();
    const at = typing ?? { start: input.value.length, end: input.value.length };
    input.setSelectionRange(at.start, at.end);
  } else if (pendingFocus) {
    app.querySelector<HTMLElement>(pendingFocus)?.focus();
  }
  pendingFocus = null;
}

function render(): void {
  const { state } = current;
  if (screen === "generator" && state.kind === "idle") {
    if (!generator) {
      void showGenerator();
    }
    return;
  }
  generator = null;
  window.clearInterval(ticker);
  const paired = current.phones.length > 0;
  let html: string;
  const end = headEnd();
  const inSettings =
    (screen === "settings" || screen === "never" || screen === "hidden") &&
    paired &&
    state.kind !== "pairing";

  switch (state.kind) {
    case "pairing":
      html = shell(
        `<div class="zk-qr" id="qr"></div><h2 class="zk-popup__title">Scan with Zarkey on your phone</h2><div class="zk-short-code zk-short-code--sm">${esc(state.code)}</div>${button("cancel", "Cancel", "outlined")}`,
      );
      break;
    case "waiting":
      html = shell(waitingBody(state), headEnd(state.phoneName));
      break;
    case "filled":
      html = shell(
        state.code
          ? result("ok", "Code filled", host(state.origin))
          : state.generated
            ? result("ok", "Password filled", host(state.origin))
            : result(
                "ok",
                state.identifier === "email"
                  ? "Email filled"
                  : state.identifier === "username"
                    ? "Username filled"
                    : "Filled",
                `${host(state.origin)}, ${state.username}`,
              ),
        end,
      );
      break;
    case "saved":
      html = shell(
        result(
          "ok",
          "Saved to Zarkey",
          state.username
            ? `${host(state.origin)}, ${state.username}`
            : host(state.origin),
        ),
        end,
      );
      break;
    case "denied":
      html = shell(
        `${result("denied", "Denied on the phone", host(state.origin))}${button("reset", "Close", "tonal")}`,
        end,
      );
      break;
    case "timeout": {
      const again = state.itemId
        ? button("save-item", "Try again", "filled", {
            icon: "sync",
            id: state.itemId,
          })
        : button(
            state.want === "code" ? "fill-code" : "fill",
            "Try again",
            "filled",
            { icon: "sync" },
          );
      html = shell(
        `${result("expired", "Timed out", host(state.origin))}${again}`,
        end,
      );
      break;
    }
    case "error":
      html = shell(
        `${result("failed", "Something went wrong", state.message)}${button("reset", "Close", "tonal")}`,
        end,
      );
      break;
    default: {
      const row = pendingRow();
      if (!paired) {
        html = shell(
          `${row}<span class="zk-site-tile zk-site-tile--xl">${icon("phone")}</span>${button("pair", "Pair with your phone", "filled", { large: true })}${relayLine()}`,
        );
      } else if (page?.status === "login" || page?.status === "identifier") {
        html = shell(
          `${row}<span class="zk-site-tile zk-site-tile--xl">${icon("globe")}</span><h2 class="zk-popup__title">${esc(host(page.origin))}</h2>${button("fill", "Fill from phone", "filled", { icon: "phone", large: true, disabled: current.busy })}`,
          end,
        );
      } else if (page?.status === "signup") {
        html = shell(
          `${row}<span class="zk-site-tile zk-site-tile--xl">${icon("globe")}</span><h2 class="zk-popup__title">${esc(host(page.origin))}</h2>${button("generate", "Generate password", "filled", { icon: "dice", large: true, disabled: current.busy })}`,
          end,
        );
      } else if (page?.status === "code") {
        html = shell(
          `${row}<span class="zk-site-tile zk-site-tile--xl">${icon("globe")}</span><h2 class="zk-popup__title">${esc(host(page.origin))}</h2>${button("fill-code", "Fill code from phone", "filled", { icon: "phone", large: true, disabled: current.busy })}`,
          end,
        );
      } else if (page?.status === "unrecognised-box") {
        html = shell(
          `${row}<span class="zk-site-tile zk-site-tile--xl">${icon("globe")}</span><h2 class="zk-popup__title">${esc(host(page.origin))}</h2>${button("fill", "Fill login", "tonal", { icon: "phone", large: true, disabled: current.busy })}${button("fill-code", "Fill code", "tonal", { icon: "key", large: true, disabled: current.busy })}`,
          end,
        );
      } else {
        html = shell(
          `${row}${page ? result("info", "No login form on this page") : ""}`,
          end,
        );
      }
    }
  }
  const typing = typingCursor();
  const inRelay = screen === "relay" && !paired && state.kind === "idle";
  const inPending = screen === "pending" && state.kind === "idle";
  const next = inSettings
    ? screen === "never"
      ? sitesView("Never save on", current.neverSave, "never-remove")
      : screen === "hidden"
        ? sitesView("Hidden on", current.hiddenOn, "hidden-remove")
        : settingsView()
    : inRelay
      ? relayView()
      : inPending
        ? pendingView()
        : html;
  if (state.kind !== "waiting" || next !== painted) {
    const scrolled =
      app.querySelector(".zk-popup__body--pending")?.scrollTop ?? 0;
    app.innerHTML = next;
    painted = next;
    const list = app.querySelector(".zk-popup__body--pending");
    if (list) {
      list.scrollTop = scrolled;
    }
  }
  restoreFocus(typing);

  if (state.kind === "pairing" && current.qr) {
    const qr = current.qr;
    if (IS_DEV) {
      (document.getElementById("qr") as HTMLElement).dataset.qr = qr;
    }
    QRCode.toString(qr, {
      type: "svg",
      margin: 0,
      errorCorrectionLevel: "M",
      color: { dark: "#0F2A2E", light: "#FFFFFF" },
    })
      .then((svg) => {
        const el = document.getElementById("qr");
        if (el) {
          el.innerHTML = svg;
        }
      })
      .catch(() => {});
  }
  if (state.kind === "waiting" && !inSettings) {
    const deadline = state.deadline;
    const tick = () => {
      const left = Math.max(0, deadline - Date.now());
      const bar = document.getElementById("bar");
      const time = document.getElementById("time");
      if (bar) {
        bar.style.width = `${Math.round((100 * left) / REQUEST_LIFETIME_MS)}%`;
      }
      if (time) {
        time.textContent = fmt(Math.ceil(left / 1000));
      }
    };
    tick();
    ticker = window.setInterval(tick, 250);
  }
}

async function refresh(): Promise<void> {
  const next = await send<View>({ type: "view" });
  if (isOneShot(next.state)) {
    shownResult = next;
  } else if (shownResult && next.state.kind !== "idle") {
    shownResult = null;
  }
  // The phones and pending logins are always the live lists, even under a result shown once.
  current = shownResult
    ? {
        ...shownResult,
        phones: next.phones,
        currentPhoneId: next.currentPhoneId,
        pending: next.pending,
        offerSave: next.offerSave,
        neverSave: next.neverSave,
        showInBoxes: next.showInBoxes,
        hiddenOn: next.hiddenOn,
      }
    : next;
  if (pairFrom !== null && !pairStarting && current.state.kind !== "pairing") {
    // A pairing started from Settings ended: back to Settings, or home after a new phone or with none.
    const before = pairFrom;
    pairFrom = null;
    if (current.state.kind === "error" && current.state.tabId === undefined) {
      current = await send<View>({ type: "reset" });
    }
    const now = current.phones.length;
    screen = now === 0 || now > before ? "home" : "settings";
  }
  if (
    (screen === "never" && current.neverSave.length === 0) ||
    (screen === "hidden" && current.hiddenOn.length === 0)
  ) {
    screen = "settings";
  }
  if (current.phones.length === 0) {
    if (screen === "settings" || screen === "never" || screen === "hidden") {
      screen = "home";
    }
    editingId = null;
  } else if (screen === "relay") {
    screen = "home";
  } else if (editingId && !current.phones.some((p) => p.id === editingId)) {
    editingId = null;
  }
  page =
    current.state.kind === "idle" && current.phones.length > 0
      ? await send<PageProbe>({ type: "probe" })
      : null;
  if (page?.status === "filled") {
    // A held password was just filled: show that result.
    await refresh();
    return;
  }
  // Leave a screen that no longer applies.
  if (
    (screen === "generator" && (page?.status !== "signup" || current.busy)) ||
    (screen === "pending" &&
      (current.state.kind !== "idle" || current.pending.length === 0))
  ) {
    screen = "home";
  }
  render();
}

async function act(action: string, id?: string): Promise<void> {
  switch (action) {
    case "menu":
      menuOpen = !menuOpen;
      pendingFocus = menuOpen ? ".zk-menu__item.is-on" : null;
      render();
      return;
    case "select":
      menuOpen = false;
      pendingFocus = ".zk-popup__phone";
      if (id) {
        current = await send<View>({ type: "select-phone", id });
      }
      await refresh();
      return;
    case "settings":
      screen = "settings";
      editingId = null;
      pendingFocus = '[data-action="back"]';
      render();
      return;
    case "back":
      if (relayChecking) {
        return;
      }
      pendingFocus = `[data-action="${
        screen === "relay"
          ? "relay"
          : screen === "generator"
            ? "generate"
            : screen === "pending"
              ? "pending"
              : screen === "never" || screen === "hidden"
                ? screen
                : "settings"
      }"]`;
      screen = screen === "never" || screen === "hidden" ? "settings" : "home";
      editingId = null;
      discarding = null;
      render();
      return;
    case "never":
    case "hidden":
      screen = action;
      pendingFocus = '[data-action="back"]';
      render();
      return;
    case "never-remove":
    case "hidden-remove":
      pendingFocus = '[data-action="back"]';
      if (id) {
        await (action === "never-remove" ? removeNever : removeHidden)(id);
      }
      await refresh();
      return;
    case "offer-save":
    case "show-boxes": {
      const save = action === "offer-save";
      const on = !(save ? current.offerSave : current.showInBoxes);
      // Asked before anything is awaited: the browser only asks from a click.
      const asked = on
        ? chrome.permissions.request({ origins: [...SITE_MATCHES] })
        : Promise.resolve(true);
      pendingFocus = `[data-action="${action}"]`;
      await Promise.all([
        (save ? setOfferChosen : setShowChosen)(on),
        asked.catch(() => false),
      ]);
      await refresh();
      return;
    }
    case "generate":
      screen = "generator";
      render();
      return;
    case "pending":
      screen = "pending";
      discarding = null;
      pendingFocus = '[data-action="back"]';
      render();
      return;
    case "discard-ask":
      discarding = id ?? null;
      pendingFocus = `[data-action="keep"][data-id="${id}"]`;
      render();
      return;
    case "keep":
      discarding = null;
      pendingFocus = `[data-action="discard-ask"][data-id="${id}"]`;
      render();
      return;
    case "discard":
      discarding = null;
      pendingFocus = '[data-action="back"]';
      if (id) {
        await send<View>({ type: "discard", id });
      }
      await refresh();
      return;
    case "copy": {
      const got = id
        ? await send<{ password: string } | null>({ type: "copy-password", id })
        : null;
      if (got) {
        await navigator.clipboard.writeText(got.password);
      }
      return;
    }
    case "relay":
      screen = "relay";
      relayDraft = current.relayUrl;
      relayError = null;
      pendingFocus = "#relay";
      render();
      return;
    case "relay-save": {
      if (relayChecking) {
        return;
      }
      relayChecking = true;
      relayError = null;
      render();
      const checked = await saveRelay(relayDraft);
      relayChecking = false;
      if (checked.ok) {
        screen = "home";
        pendingFocus = '[data-action="relay"]';
        await refresh();
      } else {
        relayError = checked.message;
        pendingFocus = "#relay";
        render();
      }
      return;
    }
    case "relay-reset":
      if (relayChecking) {
        return;
      }
      await resetRelayUrl();
      screen = "home";
      relayError = null;
      pendingFocus = '[data-action="relay"]';
      await refresh();
      return;
    case "rename": {
      editingId = id ?? null;
      draft = current.phones.find((p) => p.id === id)?.name ?? "";
      pendingFocus = "#rename";
      render();
      return;
    }
    case "cancel-rename": {
      pendingFocus = `[data-action="rename"][data-id="${editingId}"]`;
      editingId = null;
      render();
      return;
    }
    case "save": {
      const name = cleanName(draft);
      if (editingId && name) {
        const target = editingId;
        pendingFocus = `[data-action="rename"][data-id="${target}"]`;
        editingId = null;
        current = await send<View>({
          type: "rename-phone",
          id: target,
          name,
        });
      }
      await refresh();
      return;
    }
  }
  shownResult = null;
  switch (action) {
    case "use-password": {
      const password = generator?.password();
      // A second click finds nothing to use.
      generator = null;
      screen = "home";
      if (password) {
        await send({ type: "use-password", password });
      }
      break;
    }
    case "save-item":
      screen = "home";
      if (id) {
        await send({ type: "save", id });
      }
      break;
    case "pair":
      // Only a pairing started from Settings returns there; a first pairing keeps its own error view.
      pairFrom = current.phones.length > 0 ? current.phones.length : null;
      pairStarting = true;
      try {
        current = await send<View>({ type: "start-pairing" });
      } finally {
        pairStarting = false;
      }
      break;
    case "fill":
      current = await send<View>({ type: "fill" });
      break;
    case "fill-code":
      current = await send<View>({ type: "fill", want: "code" });
      break;
    case "cancel":
      current = await send<View>({ type: "cancel" });
      break;
    case "reset":
      current = await send<View>({ type: "reset" });
      window.close();
      break;
    case "unpair":
      editingId = null;
      if (id) {
        current = await send<View>({ type: "unpair", id });
      }
      break;
  }
  await refresh();
}

document.addEventListener("click", (event) => {
  const target = (event.target as HTMLElement).closest<HTMLElement>(
    "[data-action]",
  );
  const action = target?.dataset.action;
  // Anything but the menu's own buttons closes it, also a move to another screen.
  if (menuOpen && action !== "menu" && action !== "select") {
    menuOpen = false;
    render();
  }
  if (action) {
    void act(action, target?.dataset.id);
  }
});

app.addEventListener("input", (event) => {
  const field = event.target as HTMLInputElement;
  if (field.id === "rename") {
    draft = field.value;
    const save = app.querySelector<HTMLButtonElement>('[data-action="save"]');
    if (save) {
      save.disabled = cleanName(draft) === null;
    }
  } else if (field.id === "relay") {
    relayDraft = field.value;
    if (relayError) {
      relayError = null;
      field.closest(".zk-tf")?.classList.remove("is-error");
      app.querySelector("#relay-error")?.remove();
    }
  }
});

document.addEventListener("keydown", (event) => {
  const field = event.target as HTMLElement;
  if (event.key === "Escape") {
    if (editingId) {
      event.preventDefault();
      void act("cancel-rename");
    } else if (menuOpen) {
      event.preventDefault();
      menuOpen = false;
      pendingFocus = ".zk-popup__phone";
      render();
    }
  } else if (event.key === "Enter" && field.id === "rename") {
    event.preventDefault();
    void act("save");
  } else if (event.key === "Enter" && field.id === "relay") {
    event.preventDefault();
    void act("relay-save");
  } else if (menuOpen && event.key === "Tab") {
    menuOpen = false;
    render();
  } else if (
    menuOpen &&
    ["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)
  ) {
    event.preventDefault();
    const items = [...app.querySelectorAll<HTMLElement>(".zk-menu__item")];
    const at = items.indexOf(document.activeElement as HTMLElement);
    const to =
      event.key === "Home"
        ? 0
        : event.key === "End"
          ? items.length - 1
          : (at + (event.key === "ArrowDown" ? 1 : -1) + items.length) %
            items.length;
    items[to]?.focus();
  }
});

// Tells the background the popup is open; it closes with the popup.
chrome.runtime.connect({ name: "popup" });

chrome.storage.onChanged.addListener((changes) => {
  // The generator's own saved options change nothing on screen.
  if (Object.keys(changes).some((key) => key !== GENERATOR_KEY)) {
    void refresh();
  }
});

void refresh();
