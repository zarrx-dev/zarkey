import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { watchBoxes } from "./box-watch.ts";
import { MIN_SHOWN_MS } from "./drop-card.ts";
import type {
  DropMessage,
  DropState,
  DropUpdate,
  DropView,
} from "./drop-messages.ts";

const sent: DropMessage[] = [];
/** What the background answers with. */
let held: DropView | null;
let filled = false;
let gone = false;
let answer: (message: DropMessage) => unknown;
let push: (update: Omit<DropUpdate, "type">, sender?: object) => void;
let watched: ReturnType<typeof watchBoxes>;

const view = (state: DropState = { kind: "menu" }, busy = false): DropView => ({
  phones: [{ id: "a", name: "Pixel" }],
  state,
  busy,
});

const waiting: DropState = {
  kind: "waiting",
  number: 47,
  phoneName: "Pixel",
  want: "login",
  matched: false,
  deadline: Date.now() + 60_000,
};
const noAnswer: DropState = {
  kind: "ended",
  reason: "noanswer",
  phoneId: "a",
  phoneName: "Pixel",
  message: "",
};

const login = `<form><input name="username" id="u">
  <input type="password" id="p"><button>Sign in</button></form>
  <input id="other">`;

beforeEach(() => {
  vi.useFakeTimers();
  sent.length = 0;
  held = view();
  filled = false;
  gone = false;
  answer = (message) => {
    if (message.type === "drop:generate") {
      return { password: "made-pw" };
    }
    if (message.type === "drop:fill") {
      held = view(waiting);
    } else if (message.type === "drop:cancel") {
      held = view();
    } else if (message.type === "drop:hide") {
      held = null;
    }
    return {
      view: held,
      filled: message.type === "drop:open" && filled,
    };
  };
  document.body.innerHTML = login;
  document.elementFromPoint = () => watched.card.host;
  vi.stubGlobal("chrome", {
    runtime: {
      id: "ext",
      sendMessage: async (message: DropMessage) => {
        if (gone) {
          throw new Error("Extension context invalidated.");
        }
        sent.push(message);
        return answer(message);
      },
      onMessage: {
        addListener: (
          listener: (update: DropUpdate, sender: object) => boolean,
        ) => {
          push = (update, sender = { id: "ext" }) => {
            listener({ type: "drop:update", ...update }, sender);
          };
        },
      },
    },
  });
});

afterEach(() => {
  watched.stop();
  vi.useRealTimers();
});

const wait = (ms = 0) => vi.advanceTimersByTimeAsync(ms);
const types = () => sent.map((m) => m.type);
const input = (id: string) =>
  document.querySelector(`#${id}`) as HTMLInputElement;
const find = (selector: string) =>
  watched.card.root?.querySelector<HTMLElement>(selector) ?? null;
const icon = () => find(".zk-in");
const isOpen = () => icon()?.getAttribute("aria-expanded") === "true";
const panel = () => find(".zk-drop")?.textContent ?? "";

/** Returns false when the page would not see the key. */
function key(name: string, on: Element, type = "keydown"): boolean {
  return on.dispatchEvent(
    new KeyboardEvent(type, { key: name, bubbles: true, cancelable: true }),
  );
}

async function click(id: string): Promise<void> {
  input(id).focus();
  input(id).click();
  await wait();
}

function start(): void {
  watched = watchBoxes(() => true);
}

/** Opens in the username box and waits until picks count. */
async function open(id = "u"): Promise<void> {
  start();
  await click(id);
  await wait(MIN_SHOWN_MS);
}

async function type(id: string, value: string): Promise<void> {
  input(id).value = value;
  input(id).dispatchEvent(new Event("input", { bubbles: true }));
  await wait();
}

describe("on a page", () => {
  it("does nothing until a login box gets focus", async () => {
    start();
    await wait(1_000);
    input("other").focus();
    await wait();
    expect(sent).toEqual([]);
    expect(document.querySelector("zarkey-drop")).toBeNull();
  });

  it("shows the icon alone in a box the page focused", async () => {
    start();
    input("u").focus();
    await wait();
    expect(types()).toEqual(["drop:box"]);
    expect(icon()).not.toBeNull();
    expect(isOpen()).toBe(false);
  });

  it("treats a box focused before it started as the page's", async () => {
    input("u").focus();
    start();
    await wait();
    expect(types()).toEqual(["drop:box"]);
    expect(isOpen()).toBe(false);
  });

  it("shows nothing when the background has nothing", async () => {
    held = null;
    await open();
    expect(types()).toEqual(["drop:box"]);
    expect(icon()).toBeNull();
  });

  it("opens on a click and on focus after Tab, in an empty box", async () => {
    await open();
    expect(sent.at(-1)).toEqual({ type: "drop:open", box: "login" });
    expect(isOpen()).toBe(true);

    input("other").focus();
    await wait();
    expect(icon()).toBeNull();
    key("Tab", input("other"));
    input("p").focus();
    await wait();
    expect(isOpen()).toBe(true);
  });

  it("stays closed in a box with text, until the icon is clicked", async () => {
    input("u").value = "someone";
    await open();
    expect(isOpen()).toBe(false);
    icon()?.click();
    await wait();
    expect(isOpen()).toBe(true);
    icon()?.click();
    await wait();
    expect(isOpen()).toBe(false);
  });

  it("closes on typing, but not on the events of a fill", async () => {
    watched = watchBoxes((event) => event.type !== "input" || trusted);
    let trusted = false;
    await click("u");
    await type("u", "filled");
    expect(isOpen()).toBe(true);
    trusted = true;
    await type("u", "typed");
    expect(isOpen()).toBe(false);
  });

  it("still shows the icon when typing comes before the answer", async () => {
    start();
    input("u").focus();
    input("u").click();
    await type("u", "a");
    expect(icon()).not.toBeNull();
    expect(isOpen()).toBe(false);
  });

  it("stays closed after Escape until the box is left", async () => {
    await open();
    expect(key("Escape", input("u"))).toBe(false);
    expect(key("Escape", input("u"), "keyup")).toBe(false);
    expect(isOpen()).toBe(false);
    await click("u");
    expect(isOpen()).toBe(false);
    input("other").focus();
    await wait();
    await click("u");
    expect(isOpen()).toBe(true);
  });

  it("leaves the page's keys alone while closed", async () => {
    start();
    input("u").focus();
    await wait();
    const seen = vi.fn();
    input("u").addEventListener("keydown", seen);
    for (const name of ["Enter", "ArrowDown", "Escape", "Tab"]) {
      expect(key(name, input("u"))).toBe(true);
    }
    expect(seen).toHaveBeenCalledTimes(4);
  });

  it("takes Enter and the arrows while open", async () => {
    await open();
    const seen = vi.fn();
    input("u").addEventListener("keydown", seen);
    expect(key("ArrowDown", input("u"))).toBe(false);
    expect(key("ArrowUp", input("u"))).toBe(false);
    expect(key("Enter", input("u"))).toBe(false);
    await wait();
    expect(seen).not.toHaveBeenCalled();
    expect(sent.at(-1)).toEqual({
      type: "drop:fill",
      phoneId: "a",
      want: "login",
    });
    expect(panel()).toContain("Tap 47 on your phone");
    // While waiting, Enter is the page's again.
    expect(key("Enter", input("u"))).toBe(true);
  });

  it("keeps the focus on a press in the dropdown", async () => {
    await open();
    const press = new MouseEvent("mousedown", {
      bubbles: true,
      cancelable: true,
    });
    find(".zk-menu__item")?.dispatchEvent(press);
    expect(press.defaultPrevented).toBe(true);
  });

  it("stays closed when opening filled a held password", async () => {
    filled = true;
    await open("p");
    expect(sent.at(-1)).toEqual({ type: "drop:open", box: "login" });
    expect(isOpen()).toBe(false);
    expect(icon()).not.toBeNull();
  });

  it("closes a menu when the box is left", async () => {
    await open();
    input("other").focus();
    await wait();
    expect(watched.card.root).toBeNull();
  });

  it("keeps the waiting panel when the box is left, until it ends", async () => {
    await open();
    find(".zk-menu__item")?.click();
    await wait();
    input("other").focus();
    await wait();
    expect(panel()).toContain("Tap 47");
    push({ view: view(noAnswer) });
    expect(watched.card.root).toBeNull();
  });

  it("takes the waiting panel along to the next login box", async () => {
    await open();
    find(".zk-menu__item")?.click();
    await wait();
    input("p").focus();
    await wait();
    expect(panel()).toContain("Tap 47");
    expect(isOpen()).toBe(true);
  });

  it("cancels, and is back at the rows", async () => {
    await open();
    find(".zk-menu__item")?.click();
    await wait(MIN_SHOWN_MS);
    find('[data-action="cancel"]')?.click();
    await wait();
    expect(sent.at(-1)).toEqual({ type: "drop:cancel" });
    expect(panel()).toContain("Fill from Pixel");
  });

  it("follows the background's updates", async () => {
    await open();
    push({ view: view(waiting) });
    push({ view: view(noAnswer) });
    expect(panel()).toContain("No answer from Pixel");
    expect(panel()).toContain("Try Pixel again");
    push({ view: view(), filled: true });
    expect(isOpen()).toBe(false);
    expect(icon()).not.toBeNull();
    push({ view: null });
    expect(watched.card.root).toBeNull();
  });

  it("takes updates from the background only", async () => {
    await open();
    push({ view: null }, { id: "other" });
    push({ view: null }, { id: "ext", tab: {} });
    expect(isOpen()).toBe(true);
  });

  it("tells when the ended message is closed", async () => {
    held = view(noAnswer);
    await open();
    key("Escape", input("u"));
    await wait();
    expect(sent.at(-1)).toEqual({ type: "drop:dismiss" });
  });

  it("generates a password and uses it", async () => {
    document.body.innerHTML = `<form>
      <input type="password" id="p" autocomplete="new-password"></form>`;
    await open("p");
    key("Enter", input("p"));
    await wait(MIN_SHOWN_MS);
    expect(find("code")?.textContent).toBe("made-pw");
    filled = true;
    answer = () => ({ view: view(), filled: true });
    key("Enter", input("p"));
    await wait();
    expect(sent.at(-1)).toEqual({ type: "drop:use", password: "made-pw" });
    expect(isOpen()).toBe(false);
  });

  it.each([
    ["a null view", { view: null }, false],
    ["nothing", null, true],
    ["undefined", undefined, true],
  ])("gets %s instead of a password", async (_name, reply, stays) => {
    document.body.innerHTML = `<form>
      <input type="password" id="p" autocomplete="new-password"></form>`;
    await open("p");
    answer = () => reply;
    key("Enter", input("p"));
    await wait();
    expect(find("code")).toBeNull();
    expect(isOpen()).toBe(stays);
    expect(watched.card.root !== null).toBe(stays);
  });

  it("removes everything on Hide on this site", async () => {
    await open();
    find('[data-action="hide"]')?.click();
    await wait();
    expect(sent.at(-1)).toEqual({ type: "drop:hide" });
    expect(watched.card.root).toBeNull();
  });

  it("takes nothing inside a shadow root for a box", async () => {
    document.body.innerHTML = `<div id="h"></div>`;
    const root = (document.querySelector("#h") as Element).attachShadow({
      mode: "open",
    });
    root.innerHTML = `<input type="password" id="s">`;
    start();
    const field = root.querySelector("input") as HTMLInputElement;
    field.focus();
    field.click();
    await wait();
    expect(sent).toEqual([]);
    expect(watched.card.root).toBeNull();
  });

  it("ignores focus, clicks and keys a script made", async () => {
    watched = watchBoxes();
    input("u").dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
    input("u").dispatchEvent(new MouseEvent("click", { bubbles: true }));
    key("Tab", input("u"));
    await wait();
    expect(sent).toEqual([]);
  });

  it("asks again for a page from the back/forward cache", async () => {
    await open();
    const event = new Event("pageshow");
    Object.defineProperty(event, "persisted", { value: true });
    dispatchEvent(event);
    await wait();
    expect(sent.at(-1)).toEqual({ type: "drop:box" });
    expect(isOpen()).toBe(false);
  });

  it("removes itself when the extension is gone", async () => {
    await open();
    gone = true;
    find(".zk-menu__item")?.click();
    await wait();
    expect(watched.card.root).toBeNull();
  });
});
