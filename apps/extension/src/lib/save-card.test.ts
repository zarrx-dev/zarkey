import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createCard } from "./save-card.ts";
import type { CardMessage, CardView } from "./save-messages.ts";

const sent: CardMessage[] = [];
let card: ReturnType<typeof createCard>;

const offer = (more: Partial<CardView> = {}): CardView => ({
  id: "o1",
  state: "offer",
  host: "example.com",
  username: "zk-test-alpha",
  generated: false,
  phoneName: "",
  phones: [
    { id: "a", name: "Pixel" },
    { id: "b", name: "iQOO" },
  ],
  phoneId: "a",
  deadline: 0,
  expires: Date.now() + 120_000,
  shown: true,
  busy: false,
  ...more,
});

beforeEach(() => {
  sent.length = 0;
  card = createCard(
    (message) => sent.push(message),
    () => true,
  );
});

afterEach(() => {
  card.remove();
});

const find = (selector: string) =>
  card.root?.querySelector<HTMLElement>(selector) ?? null;
const picker = () => find(".zk-phone-pick__btn") as HTMLElement;
const items = () => [
  ...(card.root?.querySelectorAll<HTMLElement>(".zk-menu__item") ?? []),
];
const focused = () => card.root?.activeElement;
const press = (key: string) =>
  focused()?.dispatchEvent(
    new KeyboardEvent("keydown", { key, bubbles: true, composed: true }),
  );

describe("the phone picker on the card", () => {
  it("is there only with phones to choose from", () => {
    card.show(offer({ phones: [], phoneId: "" }));
    expect(find(".zk-phone-pick")).toBeNull();
    card.show(offer());
    expect(picker().textContent).toBe("Pixel");
    card.show(offer({ state: "noanswer", phoneName: "Pixel" }));
    expect(picker().textContent).toBe("Pixel");
  });

  it("does not take focus by being shown", () => {
    card.show(offer());
    expect(focused()).toBeNull();
  });

  it("opens on the chosen phone and sends the one picked", () => {
    card.show(offer());
    picker().click();
    expect(picker().getAttribute("aria-expanded")).toBe("true");
    expect(items().map((i) => i.getAttribute("aria-checked"))).toEqual([
      "true",
      "false",
    ]);
    expect(focused()).toBe(items()[0]);
    press("ArrowDown");
    expect(focused()).toBe(items()[1]);
    press("ArrowDown");
    expect(focused()).toBe(items()[0]);

    items()[1].click();
    expect(sent).toEqual([{ type: "card:phone", id: "o1", phoneId: "b" }]);
    expect(find(".zk-menu")).toBeNull();
    expect(focused()).toBe(picker());
    // The redraw that follows keeps focus on the picker.
    card.show(offer({ phoneId: "b" }));
    expect(picker().textContent).toBe("iQOO");
    expect(focused()).toBe(picker());
  });

  it("closes on Escape, which leaves the card", () => {
    card.show(offer());
    picker().click();
    press("Escape");
    expect(find(".zk-menu")).toBeNull();
    expect(focused()).toBe(picker());
    expect(sent).toEqual([]);
    press("Escape");
    expect(sent).toEqual([{ type: "card:close", id: "o1" }]);
  });

  it("closes on a click on the page or elsewhere on the card", () => {
    card.show(offer());
    picker().click();
    document.body.click();
    expect(find(".zk-menu")).toBeNull();
    expect(picker().getAttribute("aria-expanded")).toBe("false");

    picker().click();
    (find(".zk-row") as HTMLElement).click();
    expect(find(".zk-menu")).toBeNull();
    expect(sent).toEqual([]);
  });

  it("is closed by a redraw", () => {
    card.show(offer());
    picker().click();
    card.show(offer({ busy: true }));
    expect(find(".zk-menu")).toBeNull();
    expect(focused()).toBe(picker());
    picker().click();
    expect(items()).toHaveLength(2);
  });

  it("ignores clicks a script made", () => {
    card.remove();
    card = createCard((message) => sent.push(message));
    card.show(offer());
    picker().click();
    expect(find(".zk-menu")).toBeNull();
    expect(sent).toEqual([]);
  });
});
