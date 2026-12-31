import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createDropCard,
  type DropAction,
  drawnPlainly,
  MIN_SHOWN_MS,
  pickCounts,
  type Shown,
} from "./drop-card.ts";
import type { DropView } from "./drop-messages.ts";

const sent: DropAction[] = [];
let card: ReturnType<typeof createDropCard>;
let lost = 0;
/** What elementFromPoint says is on top: the host, unless a test covers it. */
let top: () => Element | null;

const view = (more: Partial<DropView> = {}): DropView => ({
  phones: [
    { id: "a", name: "Pixel" },
    { id: "b", name: "iQOO" },
  ],
  state: { kind: "menu" },
  busy: false,
  ...more,
});

const box = () => document.querySelector("#x") as HTMLInputElement;
const show = (more: Partial<Shown> = {}) =>
  card.show({
    box: box(),
    kind: "login",
    view: view(),
    open: true,
    ...more,
  });
const find = (selector: string) =>
  card.root?.querySelector<HTMLElement>(selector) ?? null;
const rows = () => [
  ...(card.root?.querySelectorAll<HTMLElement>(".zk-drop button") ?? []),
];
const labels = () => rows().map((row) => row.textContent);
const on = () => find(".is-on")?.textContent;
const status = () => find('[role="status"]')?.textContent;
const settle = () => vi.advanceTimersByTime(MIN_SHOWN_MS);

beforeEach(() => {
  vi.useFakeTimers();
  sent.length = 0;
  lost = 0;
  document.body.innerHTML = `<input id="x">`;
  top = () => card.host;
  document.elementFromPoint = () => top();
  card = createDropCard(
    (action) => sent.push(action),
    () => {
      lost += 1;
    },
    () => true,
  );
});

afterEach(() => {
  card.remove();
  vi.useRealTimers();
});

describe("the dropdown", () => {
  it("shows the icon alone until it is open", () => {
    show({ open: false });
    expect(find(".zk-in")?.getAttribute("aria-expanded")).toBe("false");
    expect(find(".zk-in")?.getAttribute("aria-label")).toBe("Zarkey");
    expect(rows()).toEqual([]);
    expect(document.documentElement.innerHTML).not.toContain("Fill from");
  });

  it("has a row per phone and the hide row", () => {
    show();
    expect(labels()).toEqual([
      "Fill from Pixel",
      "Fill from iQOO",
      "Hide on this site",
    ]);
    expect(on()).toBe("Fill from Pixel");
    expect(status()).toBe("Fill from Pixel");
    show({ kind: "code" });
    expect(labels()[0]).toBe("Get code from Pixel");
    show({ kind: "new-password" });
    expect(labels().slice(0, 2)).toEqual([
      "Generate password",
      "Fill from Pixel",
    ]);
  });

  const wants = () => rows().map((row) => row.dataset.want);

  it("offers both on a password-or-code box, the logins first", () => {
    show({
      kind: "login-or-code",
      view: view({ phones: [{ id: "a", name: "Pixel" }] }),
    });
    expect(labels()).toEqual([
      "Fill from Pixel",
      "Get code from Pixel",
      "Hide on this site",
    ]);
    show({ kind: "login-or-code" });
    expect(labels()).toEqual([
      "Fill from Pixel",
      "Fill from iQOO",
      "Get code from Pixel",
      "Get code from iQOO",
      "Hide on this site",
    ]);
    expect(wants()).toEqual(["login", "login", "code", "code", undefined]);
    settle();
    rows()[0].click();
    rows()[3].click();
    expect(sent).toEqual([
      { type: "fill", phoneId: "a", want: "login" },
      { type: "fill", phoneId: "b", want: "code" },
    ]);
  });

  it.each([
    [
      "login",
      [
        "Try iQOO again",
        "Fill from Pixel",
        "Get code from Pixel",
        "Get code from iQOO",
      ],
    ],
    [
      "code",
      [
        "Try iQOO again",
        "Fill from Pixel",
        "Fill from iQOO",
        "Get code from Pixel",
      ],
    ],
  ] as const)("retries only the %s row that was asked", (want, expected) => {
    show({
      kind: "login-or-code",
      view: view({
        state: {
          kind: "ended",
          reason: "noanswer",
          phoneId: "b",
          phoneName: "iQOO",
          message: "",
          want,
        },
      }),
    });
    expect(labels().slice(0, -1)).toEqual(expected);
    settle();
    rows()[0].click();
    expect(sent).toEqual([{ type: "fill", phoneId: "b", want }]);
  });

  it("moves the highlight and picks it", () => {
    show({ kind: "code" });
    settle();
    card.move(1);
    expect(status()).toBe("Get code from iQOO");
    expect(card.pick()).toBe(true);
    card.move(-1);
    card.move(-1);
    expect(on()).toBe("Hide on this site");
    card.pick();
    expect(sent).toEqual([
      { type: "fill", phoneId: "b", want: "code" },
      { type: "hide" },
    ]);
  });

  it("starts nothing while busy, and never highlights Hide on its own", () => {
    show({ view: view({ busy: true }) });
    settle();
    expect(rows()[0].hasAttribute("disabled")).toBe(true);
    expect(on()).toBeUndefined();
    expect(card.pick()).toBe(false);
    rows()[0].click();
    expect(sent).toEqual([]);
  });

  it("puts the asked phone first after no answer", () => {
    show({
      view: view({
        state: {
          kind: "ended",
          reason: "noanswer",
          phoneId: "b",
          phoneName: "iQOO",
          message: "",
        },
      }),
    });
    expect(find(".zk-drop__ask")?.textContent).toBe("No answer from iQOO");
    expect(labels().slice(0, 2)).toEqual(["Try iQOO again", "Fill from Pixel"]);
  });

  it.each([
    ["denied", "", "Denied on the phone"],
    ["error", "<b>No relay</b>", "<b>No relay</b>"],
  ] as const)("says how it ended: %s", (reason, message, expected) => {
    show({
      view: view({
        state: {
          kind: "ended",
          reason,
          phoneId: "",
          phoneName: "",
          message,
        },
      }),
    });
    expect(find(".zk-drop__ask b")?.textContent).toBe(expected);
    expect(find(".zk-drop__ask b b")).toBeNull();
  });

  it("shows the number, the time left and Cancel while waiting", () => {
    const waiting = (matched: boolean, want: "login" | "code" = "login") =>
      view({
        state: {
          kind: "waiting",
          number: 47,
          phoneName: "Pixel",
          want,
          matched,
          deadline: Date.now() + 52_000,
        },
      });
    show({ view: waiting(false) });
    expect(find(".zk-drop__text")?.textContent).toBe(
      "Tap 47 on your phonePixel",
    );
    expect(find(".zk-expiry")?.textContent).toBe("Expires in0:52");
    vi.advanceTimersByTime(2_000);
    expect(find(".zk-expiry b")?.textContent).toBe("0:50");
    // Enter and the arrows stay the page's.
    expect(card.pick()).toBe(false);
    expect(card.move(1)).toBe(false);
    find('[data-action="cancel"]')?.click();
    expect(sent).toEqual([{ type: "cancel" }]);
    show({ view: waiting(true) });
    expect(find(".zk-drop__text b")?.textContent).toBe(
      "Choose the login on your phone",
    );
    show({ view: waiting(true, "code") });
    expect(status()).toBe("Choose the code on your phone");
  });

  it("offers a generated password and drops it with the panel", () => {
    show({ kind: "new-password" });
    card.setPassword("vR7#kT2m");
    settle();
    expect(find("code")?.textContent).toBe("vR7#kT2m");
    expect(on()).toBe("Use password");
    card.pick();
    find('[aria-label="Regenerate"]')?.click();
    expect(sent).toEqual([
      { type: "use", password: "vR7#kT2m" },
      { type: "generate" },
    ]);
    show({ kind: "new-password", open: false });
    show({ kind: "new-password" });
    expect(find("code")).toBeNull();
    expect(card.root?.innerHTML).not.toContain("vR7#kT2m");
  });

  it("goes inside a modal dialog that holds the box", () => {
    document.body.innerHTML = `<dialog open><input id="x"></dialog>`;
    const dialog = document.querySelector("dialog") as HTMLDialogElement;
    // happy-dom does not know :modal.
    vi.spyOn(dialog, "matches").mockReturnValue(true);
    show();
    expect(card.host?.parentElement).toBe(dialog);
  });

  it("goes on the root element otherwise, and tells of a removed box", () => {
    show();
    expect(card.host?.parentElement).toBe(document.documentElement);
    box().remove();
    vi.advanceTimersByTime(50);
    expect(lost).toBe(1);
  });
});

describe("against a page that tricks", () => {
  it("ignores events a script made", () => {
    card = createDropCard(
      (action) => sent.push(action),
      () => {},
    );
    show();
    settle();
    rows()[0].click();
    expect(sent).toEqual([]);
  });

  it("ignores a pick right after the dropdown appears", () => {
    show();
    vi.advanceTimersByTime(MIN_SHOWN_MS - 50);
    rows()[0].click();
    expect(card.pick()).toBe(true);
    expect(sent).toEqual([]);
    vi.advanceTimersByTime(50);
    rows()[0].click();
    expect(sent).toHaveLength(1);
  });

  it("waits again after the dropdown moved with its box", () => {
    let y = 100;
    box().getBoundingClientRect = () => new DOMRect(20, y, 300, 40);
    show();
    settle();
    y = 300;
    vi.advanceTimersByTime(50);
    rows()[0].click();
    expect(sent).toEqual([]);
  });

  it("ignores a pick with something else on top", () => {
    show();
    settle();
    top = () => document.body;
    rows()[0].click();
    card.pick();
    find(".zk-in")?.click();
    expect(sent).toEqual([]);
  });

  it.each([
    ["opacity", "0.01"],
    ["filter", "blur(1px)"],
    ["clip-path", "inset(50%)"],
    ["transform", "scale(0.5)"],
    ["visibility", "hidden"],
    ["display", "none"],
  ])("ignores a pick when an ancestor has %s: %s", (name, value) => {
    show();
    settle();
    document.documentElement.style.setProperty(name, value);
    rows()[0].click();
    expect(sent).toEqual([]);
    document.documentElement.style.removeProperty(name);
  });

  it("allows a transform that only moves", () => {
    show();
    const host = card.host as HTMLElement;
    for (const value of ["translate(-50%, -50%)", "matrix(1,0,0,1,4,5)"]) {
      document.body.style.transform = value;
      document.body.append(host);
      expect(drawnPlainly(host)).toBe(true);
    }
    document.body.style.transform = "";
  });

  it("needs the time, the place and the sight of it", () => {
    show();
    const host = card.host as HTMLElement;
    const pick = { host, point: { x: 1, y: 1 }, shownFor: 300, visible: true };
    expect(pickCounts(pick)).toBe(true);
    expect(pickCounts({ ...pick, shownFor: 299 })).toBe(false);
    expect(pickCounts({ ...pick, visible: false })).toBe(false);
    expect(pickCounts({ ...pick, shownFor: null })).toBe(true);
  });

  it("goes by IntersectionObserver where it tracks visibility", () => {
    let say: (visible: boolean) => void = () => {};
    vi.stubGlobal(
      "IntersectionObserverEntry",
      class {
        get isVisible() {
          return true;
        }
      },
    );
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        constructor(report: (entries: { isVisible: boolean }[]) => void) {
          say = (isVisible) => report([{ isVisible }]);
        }
        observe() {}
        disconnect() {}
      },
    );
    show();
    settle();
    rows()[0].click();
    expect(sent).toEqual([]);
    say(true);
    rows()[0].click();
    expect(sent).toHaveLength(1);
    say(false);
    rows()[0].click();
    expect(sent).toHaveLength(1);
    vi.unstubAllGlobals();
  });
});

describe("where it is put", () => {
  const rect = (x: number, y: number, w: number, h: number) =>
    new DOMRect(x, y, w, h);

  function layOut(boxRect: DOMRect): void {
    document.documentElement.getBoundingClientRect = () =>
      rect(0, 0, 1024, 768);
    box().getBoundingClientRect = () => boxRect;
  }

  afterEach(() => {
    delete (document.documentElement as { getBoundingClientRect?: unknown })
      .getBoundingClientRect;
    delete (document as { elementsFromPoint?: unknown }).elementsFromPoint;
  });

  const px = (selector: string, name: "left" | "top" | "width") =>
    Number.parseFloat(find(selector)?.style[name] ?? "");

  it("is at the box's right end, the dropdown under it", () => {
    layOut(rect(100, 100, 320, 46));
    show();
    expect([px(".zk-in", "left"), px(".zk-in", "top")]).toEqual([384, 107]);
    expect([px(".zk-drop", "left"), px(".zk-drop", "top")]).toEqual([100, 152]);
    expect(px(".zk-drop", "width")).toBe(320);
  });

  it("moves left past the site's own button", () => {
    layOut(rect(100, 100, 320, 46));
    const own = document.createElement("button");
    own.getBoundingClientRect = () => rect(384, 107, 32, 32);
    document.body.append(own);
    document.elementsFromPoint = (x: number) =>
      x >= 384 && x <= 416 ? [own, box()] : [box()];
    show();
    expect(px(".zk-in", "left")).toBe(350);
  });

  it("has no icon in a narrow box, and keeps the width in bounds", () => {
    layOut(rect(100, 100, 48, 46));
    show({ kind: "code" });
    expect(find(".zk-in")?.style.display).toBe("none");
    expect(px(".zk-drop", "width")).toBe(280);
  });

  it("has no icon over a see-through box, and the dropdown as usual", () => {
    layOut(rect(100, 100, 360, 68));
    box().style.opacity = "0";
    show({ kind: "code" });
    expect(find(".zk-in")?.style.display).toBe("none");
    expect([px(".zk-drop", "left"), px(".zk-drop", "top")]).toEqual([100, 174]);
    expect(labels()[0]).toBe("Get code from Pixel");
  });

  it("goes above a box with no room below", () => {
    layOut(rect(100, 700, 500, 46));
    show({ open: false });
    Object.defineProperty(find(".zk-drop"), "offsetHeight", { value: 150 });
    show();
    expect(px(".zk-drop", "top")).toBe(544);
    expect(px(".zk-drop", "width")).toBe(360);
  });
});
