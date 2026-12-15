import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { scanCodeForm } from "./fill.ts";

function page(html: string): void {
  document.body.innerHTML = html;
}

function all(selector: string): HTMLInputElement[] {
  return Array.from(document.querySelectorAll<HTMLInputElement>(selector));
}

beforeEach(() => {
  document.body.innerHTML = "";
});

describe("scanCodeForm", () => {
  it("fills a field with the one-time-code hint", () => {
    page(
      `<form><input type="text" name="x" autocomplete="one-time-code"></form>`,
    );
    const events: string[] = [];
    const field = all("input")[0];
    field.addEventListener("input", () => events.push("input"));
    field.addEventListener("change", () => events.push("change"));
    expect(scanCodeForm(null)).toEqual({ isCodePage: true, filled: false });
    expect(field.value).toBe("");
    expect(scanCodeForm("482913")).toEqual({ isCodePage: true, filled: true });
    expect(field.value).toBe("482913");
    expect(events).toEqual(["input", "change"]);
  });

  it("fills a single short numeric field named like a code", () => {
    page(`<input type="text" name="email-search">
      <label for="v">Verification code</label>
      <input id="v" type="text" inputmode="numeric" maxlength="6">`);
    expect(scanCodeForm("123456").filled).toBe(true);
    expect(all("#v")[0].value).toBe("123456");
  });

  it("finds a field by its name and maxlength", () => {
    page(`<input type="text" name="otp" maxlength="8">`);
    expect(scanCodeForm("ab12CD34").filled).toBe(true);
    expect(all("input")[0].value).toBe("ab12CD34");
  });

  it("fills one character per box in a row of split boxes", () => {
    page(`<div>${"<input maxlength='1' inputmode='numeric'>".repeat(6)}</div>`);
    expect(scanCodeForm(null).isCodePage).toBe(true);
    expect(scanCodeForm("907125")).toEqual({ isCodePage: true, filled: true });
    expect(all("input").map((el) => el.value)).toEqual([
      "9",
      "0",
      "7",
      "1",
      "2",
      "5",
    ]);
  });

  it("does not fill split boxes when the code length differs", () => {
    page(`<div>${"<input maxlength='1'>".repeat(6)}</div>`);
    expect(scanCodeForm("1234")).toEqual({
      isCodePage: true,
      filled: false,
      reason: "length",
    });
    expect(all("input").every((el) => el.value === "")).toBe(true);
  });

  it("is not a code page when a password field is visible", () => {
    page(`<input type="text" autocomplete="one-time-code">
      <input type="password" name="pw">`);
    expect(scanCodeForm("123456")).toEqual({
      isCodePage: false,
      filled: false,
    });
    expect(all("input")[0].value).toBe("");
  });

  describe("split rows without maxlength 1", () => {
    const rects = new Map<Element, DOMRect>();
    const original = HTMLElement.prototype.getBoundingClientRect;
    function rect(x: number, y: number, w: number, h: number): DOMRect {
      return {
        x,
        y,
        left: x,
        top: y,
        width: w,
        height: h,
        right: x + w,
        bottom: y + h,
        toJSON: () => ({}),
      } as DOMRect;
    }
    /** Lays the inputs out in one line of boxes of the given width. */
    function layoutRow(inputs: HTMLInputElement[], w: number, y = 100): void {
      inputs.forEach((el, i) => {
        rects.set(el, rect(10 + i * (w + 8), y, w, 48));
      });
    }
    beforeEach(() => {
      rects.clear();
      HTMLElement.prototype.getBoundingClientRect = function (this: Element) {
        return (
          rects.get(this) ??
          (this === document.documentElement
            ? rect(0, 0, 1024, 768)
            : rect(0, 0, 300, 30))
        );
      };
    });
    afterEach(() => {
      HTMLElement.prototype.getBoundingClientRect = original;
    });

    const digits = (n: number, attrs: string) =>
      `<div>${`<input ${attrs}>`.repeat(n)}</div>`;

    it("(a) six boxes with no maxlength, numeric", () => {
      page(
        `<form>${digits(6, "type='text' inputmode='numeric'")}<button>Verify</button></form>`,
      );
      layoutRow(all("input"), 48);
      expect(scanCodeForm("907125")).toEqual({
        isCodePage: true,
        filled: true,
      });
      expect(
        all("input")
          .map((el) => el.value)
          .join(""),
      ).toBe("907125");
    });

    it("(a) six tel boxes with no maxlength", () => {
      page(digits(6, "type='tel'"));
      layoutRow(all("input"), 48);
      expect(scanCodeForm(null).isCodePage).toBe(true);
    });

    it("(b) six boxes that all carry the one-time-code hint", () => {
      page(digits(6, "type='text' autocomplete='one-time-code'"));
      expect(scanCodeForm("123456")).toEqual({
        isCodePage: true,
        filled: true,
      });
      expect(
        all("input")
          .map((el) => el.value)
          .join(""),
      ).toBe("123456");
    });

    it("Cloudflare's 2FA boxes (first box maxlength 6, all one-time-code)", () => {
      const box = (id: string, extra: string) =>
        `<input data-length="6" id="${id}" type="text" inputmode="numeric" autocomplete="one-time-code" autocorrect="off" spellcheck="false" pattern="\\d{1}" ${extra} value="">`;
      page(
        `<div role="group">${box("base-ui-:r7:", 'maxlength="6" tabindex="0"')}${[
          2, 3, 4, 5, 6,
        ]
          .map((n) => box(`base-ui-:r7:-${n}`, 'tabindex="-1"'))
          .join("")}</div>`,
      );
      expect(scanCodeForm(null)).toEqual({ isCodePage: true, filled: false });
      expect(scanCodeForm("482913")).toEqual({
        isCodePage: true,
        filled: true,
      });
      expect(
        all("input")
          .map((el) => el.value)
          .join(""),
      ).toBe("482913");
    });

    const cfBox = (id: string, extra: string) =>
      `<input data-length="6" id="${id}" type="text" inputmode="numeric" autocomplete="one-time-code" ${extra} value="">`;
    const cfSix = () =>
      cfBox("b1", 'maxlength="6"') +
      [2, 3, 4, 5, 6].map((n) => cfBox(`b${n}`, "")).join("");
    const six = () => all("input").slice(0, 6);

    it("Cloudflare's six boxes plus an invisible seventh (opacity 0, 1px)", () => {
      page(
        `<div role="group">${cfSix()}${cfBox("hid", 'style="position:absolute;opacity:0;width:1px;height:1px"')}</div>`,
      );
      const inputs = all("input");
      layoutRow(inputs.slice(0, 6), 48);
      rects.set(inputs[6], rect(0, 0, 1, 1));
      const keys: string[] = [];
      inputs[0].addEventListener("keydown", (e) => keys.push(e.key));
      expect(scanCodeForm(null).isCodePage).toBe(true);
      expect(scanCodeForm("482913")).toEqual({
        isCodePage: true,
        filled: true,
      });
      expect(
        six()
          .map((el) => el.value)
          .join(""),
      ).toBe("482913");
      expect(inputs[6].value).toBe("");
      expect(keys).toEqual(["4"]);
    });

    it("Cloudflare's six boxes plus an aria-hidden seventh", () => {
      page(
        `<div role="group">${cfSix()}<span aria-hidden="true">${cfBox("hid", "")}</span></div>`,
      );
      const inputs = all("input");
      layoutRow(inputs, 48);
      expect(scanCodeForm("482913").filled).toBe(true);
      expect(
        six()
          .map((el) => el.value)
          .join(""),
      ).toBe("482913");
      expect(inputs[6].value).toBe("");
    });

    it("skips a clipped seventh box", () => {
      page(
        `<div>${cfSix()}${cfBox("hid", 'style="position:absolute;clip:rect(0 0 0 0)"')}</div>`,
      );
      layoutRow(all("input"), 48);
      expect(scanCodeForm("482913").filled).toBe(true);
      expect(all("input")[6].value).toBe("");
    });

    it("reports a length problem when the code does not fit six boxes", () => {
      page(`<div role="group">${cfSix()}</div>`);
      layoutRow(all("input"), 48);
      expect(scanCodeForm("48291357")).toEqual({
        isCodePage: true,
        filled: false,
        reason: "length",
      });
      expect(all("input").every((el) => el.value === "")).toBe(true);
    });

    it("fills the run of equal boxes when a different-sized extra field is present", () => {
      page(`<div role="group">${cfSix()}${cfBox("odd", "")}</div>`);
      const inputs = all("input");
      layoutRow(inputs.slice(0, 6), 48);
      rects.set(inputs[6], rect(400, 100, 200, 48));
      expect(scanCodeForm("482913").filled).toBe(true);
      expect(inputs[6].value).toBe("");
      expect(
        six()
          .map((el) => el.value)
          .join(""),
      ).toBe("482913");
    });

    it("pastes the whole code into the first box when the counts differ", () => {
      page(
        `<div role="group">${cfBox("b1", "")}${[2, 3, 4, 5, 6]
          .map((n) => cfBox(`b${n}`, ""))
          .join("")}</div>`,
      );
      layoutRow(all("input"), 48);
      expect(scanCodeForm("48291357")).toEqual({
        isCodePage: true,
        filled: true,
      });
      expect(all("input")[0].value).toBe("48291357");
      expect(all("input")[1].value).toBe("");
    });

    it("(c) six boxes with a maxlength other than 1", () => {
      page(digits(6, "type='text' maxlength='2'"));
      layoutRow(all("input"), 40);
      expect(scanCodeForm("654321").filled).toBe(true);
      expect(all("input")[5].value).toBe("1");
    });

    it("(d) six boxes with generic aria-labels", () => {
      page(
        `<div>${[1, 2, 3, 4, 5, 6].map((n) => `<input type="text" aria-label="Digit ${n}">`).join("")}</div>`,
      );
      layoutRow(all("input"), 44);
      expect(scanCodeForm("111222").filled).toBe(true);
    });

    it("does not treat wide fields on one line as a code row", () => {
      page(digits(4, "type='text'"));
      layoutRow(all("input"), 200);
      expect(scanCodeForm(null).isCodePage).toBe(false);
    });

    it("is not a code page for an address form with short fields side by side", () => {
      page(`<form>
        <div><input name="fullname"><input name="street"></div>
        <div><input name="city"><input name="state"><input name="zip"><input name="country"></div>
      </form>`);
      const [name, street, city, state, zip, country] = all("input");
      rects.set(name, rect(10, 10, 300, 32));
      rects.set(street, rect(320, 10, 300, 32));
      layoutRow([city, state, zip, country], 60, 60);
      expect(scanCodeForm(null).isCodePage).toBe(false);
    });

    it("is not a code page for a card number row in a payment form", () => {
      page(`<form>
        <input name="holder" autocomplete="cc-name">
        <div class="num">${"<input type='text' inputmode='numeric'>".repeat(4)}</div>
        <input name="expiry" autocomplete="cc-exp">
      </form>`);
      const [holder, a, b, c, d, expiry] = all("input");
      rects.set(holder, rect(10, 10, 300, 32));
      layoutRow([a, b, c, d], 60, 60);
      rects.set(expiry, rect(10, 120, 80, 32));
      expect(scanCodeForm(null).isCodePage).toBe(false);
    });

    it("is not a code page for a card row marked cc-number even alone", () => {
      page(digits(4, "type='text' autocomplete='cc-number'"));
      layoutRow(all("input"), 60);
      expect(scanCodeForm(null).isCodePage).toBe(false);
    });
  });

  it("fills OVHcloud's lone Code input with no maxlength or inputmode", () => {
    page(`<form>
      <input type="text" placeholder="Code">
      <button type="submit">Confirm</button>
      <a href="#">Try another method</a>
    </form>`);
    expect(scanCodeForm(null)).toEqual({ isCodePage: true, filled: false });
    expect(scanCodeForm("482913")).toEqual({ isCodePage: true, filled: true });
    expect(all("input")[0].value).toBe("482913");
  });

  it("is not a code page for a lone promo code input", () => {
    page(`<input type="text" placeholder="Promo code">`);
    expect(scanCodeForm(null).isCodePage).toBe(false);
  });

  it("is not a code page when a search box sits next to an unbounded Code input", () => {
    page(`<input type="text" name="search" placeholder="Search">
      <input type="text" placeholder="Code">`);
    expect(scanCodeForm(null).isCodePage).toBe(false);
  });

  it("ignores hidden or disabled fields, zip codes and plain text boxes", () => {
    page(`<input type="text" autocomplete="one-time-code" style="display:none">
      <input type="text" name="otp" disabled>
      <input type="text" name="zipcode" maxlength="5">
      <input type="text" name="username">`);
    expect(scanCodeForm(null).isCodePage).toBe(false);
  });
});
