import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SETTLE_MS, watchPage } from "./page-watch.ts";
import { SAVED_SHOWN_MS } from "./save-card.ts";
import type { CardView, PageMessage } from "./save-messages.ts";

const sent: PageMessage[] = [];
/** What the background holds for this tab. */
let held: CardView | null = null;
let push: (card: CardView | null) => void = () => {};
let watched: ReturnType<typeof watchPage>;

const offer = (more: Partial<CardView> = {}): CardView => ({
  id: "o1",
  state: "offer",
  host: "example.com",
  username: "zk-test-alpha",
  generated: false,
  phoneName: "",
  phones: [],
  phoneId: "",
  deadline: 0,
  expires: Date.now() + 120_000,
  shown: false,
  busy: false,
  ...more,
});

const login = `<form><input name="username" id="u"><input type="password" id="p">
  <button>Sign in</button></form>`;

beforeEach(() => {
  vi.useFakeTimers();
  sent.length = 0;
  held = null;
  document.body.innerHTML = login;
  vi.stubGlobal("chrome", {
    runtime: {
      id: "ext",
      sendMessage: async (message: PageMessage) => {
        sent.push(message);
        if (message.type === "card:submit") {
          held = offer();
        } else if (message.type === "card:show" && held) {
          held = { ...held, shown: true };
        } else if (message.type === "card:close") {
          held = null;
        }
        return { card: held };
      },
      onMessage: {
        addListener: (
          listener: (update: unknown, sender: object) => boolean,
        ) => {
          push = (card) => {
            listener({ type: "card:update", card }, { id: "ext" });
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

const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms);
const types = () => sent.map((m) => m.type);
const text = () => watched.card.root?.querySelector(".zk-save")?.textContent;

async function signIn(): Promise<void> {
  (document.querySelector("#u") as HTMLInputElement).value = "zk-test-alpha";
  (document.querySelector("#p") as HTMLInputElement).value = "typed pw";
  document
    .querySelector("form")
    ?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  await wait(0);
}

describe("on a page", () => {
  it("shows no card while the password field stays (wrong password)", async () => {
    watched = watchPage(() => true);
    await signIn();
    expect(sent.at(-1)).toEqual({
      type: "card:submit",
      username: "zk-test-alpha",
      password: "typed pw",
    });
    await wait(10_000);
    expect(types()).not.toContain("card:show");
    expect(watched.card.root).toBeNull();
  });

  it("sends nothing of a submitted payment form", async () => {
    document.body.innerHTML = `<form><input type="email" name="email" id="u">
      <input autocomplete="cc-number" id="n">
      <input type="password" name="cvv" id="c"><button>Pay</button></form>`;
    watched = watchPage(() => true);
    const set = (id: string, value: string) => {
      (document.querySelector(id) as HTMLInputElement).value = value;
    };
    set("#u", "a@example.com");
    set("#n", "4111111111111111");
    set("#c", "987");
    document.querySelector("button")?.click();
    document
      .querySelector("#c")
      ?.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
      );
    document
      .querySelector("form")
      ?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    await wait(0);
    expect(types()).toEqual(["card:ready"]);
    expect(JSON.stringify(sent)).not.toMatch(/4111|987/);
  });

  it("reads a revealed password, and a wrong one still gives no card", async () => {
    watched = watchPage(() => true);
    const field = document.querySelector("#p") as HTMLInputElement;
    // The click on "show password" comes before the page changes the field.
    field.dispatchEvent(new Event("click", { bubbles: true }));
    field.type = "text";
    await signIn();
    expect(sent.at(-1)).toEqual({
      type: "card:submit",
      username: "zk-test-alpha",
      password: "typed pw",
    });
    await wait(10_000);
    expect(types()).not.toContain("card:show");
    // The same form comes back.
    document.body.innerHTML = login;
    await wait(10_000);
    expect(types()).not.toContain("card:show");
  });

  it("shows the card once a single-page app drops the field", async () => {
    watched = watchPage(() => true);
    await signIn();
    document.body.innerHTML = "<p>Welcome</p>";
    await wait(SETTLE_MS / 2);
    expect(watched.card.root).toBeNull();
    await wait(SETTLE_MS);
    expect(types()).toContain("card:show");
    expect(text()).toContain("Save to Zarkey?");
    expect(text()).toContain("example.com");
    expect(text()).toContain("Never for this site");
    expect(document.documentElement.innerHTML).not.toContain("Save to Zarkey");
    expect(text()).not.toContain("typed pw");
  });

  it("does not act on events and clicks a script made", async () => {
    watched = watchPage();
    await signIn();
    expect(types()).toEqual(["card:ready"]);

    push(offer({ shown: true }));
    watched.card.root?.querySelector<HTMLElement>("button")?.click();
    await wait(0);
    expect(types()).toEqual(["card:ready"]);
  });

  it("offers only Save and Close for a generated password", async () => {
    document.body.innerHTML = "";
    held = offer({ generated: true, shown: true, username: "" });
    watched = watchPage(() => true);
    await wait(0);
    expect(text()).toContain("New password");
    expect(text()).not.toContain("Never for this site");
  });

  it("follows the request on the next page, and closes a saved card", async () => {
    held = offer({
      state: "waiting",
      shown: true,
      phoneName: "Pixel",
      deadline: Date.now() + 46_000,
    });
    watched = watchPage(() => true);
    await wait(0);
    // A waiting card shows even with a password field on the new page.
    expect(text()).toContain("Confirm on Pixel");
    expect(text()).toContain("0:46");

    push(offer({ state: "saved", shown: true, phoneName: "Pixel" }));
    expect(text()).toContain("Saved to Zarkey");
    await wait(SAVED_SHOWN_MS);
    expect(sent.at(-1)).toEqual({ type: "card:close", id: "o1" });
    expect(watched.card.root).toBeNull();
  });

  it.each([
    [{ state: "denied" as const }, "Not saved"],
    [
      { state: "noanswer" as const, phoneName: "Pixel" },
      "No answer from PixelTry again",
    ],
  ])("draws the result %o", async (more, expected) => {
    held = offer({ ...more, shown: true });
    watched = watchPage(() => true);
    await wait(0);
    expect(text()).toBe(expected);
  });

  it("removes an offer nobody answered", async () => {
    document.body.innerHTML = "";
    held = offer({ shown: true });
    watched = watchPage(() => true);
    await wait(120_000);
    expect(watched.card.root).toBeNull();
  });
});
