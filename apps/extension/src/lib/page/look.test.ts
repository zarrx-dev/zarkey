import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { boxKind } from "./box-kind.ts";
import {
  ariaAndLabelTexts,
  editableInputs,
  visible,
  visibleForCode,
} from "./dom.ts";
import { look, looking } from "./look.ts";

function box(selector = "#x"): HTMLInputElement {
  return document.querySelector(selector) as HTMLInputElement;
}

beforeEach(() => {
  document.body.innerHTML = "";
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("look", () => {
  it("computes the style of each element once, however many boxes", () => {
    const count = 200;
    const depth = 12;
    document.body.innerHTML = `${"<div>".repeat(depth)}<input id="x" name="username">${"<input>".repeat(count - 2)}<input type="password">${"</div>".repeat(depth)}`;
    const styles = vi.spyOn(document.defaultView as Window, "getComputedStyle");

    expect(boxKind(box())).toBe("login");

    // The boxes, the elements around them, body and html: once each.
    expect(styles.mock.calls.length).toBeLessThanOrEqual(count + depth + 2);
  });

  it("gives the new answer once the page has changed", () => {
    document.body.innerHTML = `<div id="d"><input id="x"></div>`;
    const wrap = document.querySelector("#d") as HTMLElement;
    expect(look(() => visible(box()))).toBe(true);
    wrap.style.display = "none";
    expect(look(() => visible(box()))).toBe(false);
    wrap.style.display = "";
    document.body.insertAdjacentHTML("beforeend", "<input>");
    expect(look(() => editableInputs())).toHaveLength(2);
  });

  it("leaves nothing behind when it throws", () => {
    document.body.innerHTML = `<input id="x">`;
    expect(() =>
      look(() => {
        visible(box());
        throw new Error("broken");
      }),
    ).toThrow("broken");
    expect(looking()).toBe(false);
    box().hidden = true;
    expect(visible(box())).toBe(false);
  });

  it("joins a look inside another to the outer one", () => {
    look(() => {
      look(() => {});
      expect(looking()).toBe(true);
    });
    expect(looking()).toBe(false);
  });

  it("hands out lists that a caller can change", () => {
    document.body.innerHTML = "<input><input>";
    look(() => {
      editableInputs().pop();
      expect(editableInputs()).toHaveLength(2);
    });
  });

  it("answers as outside a look, clear or not", () => {
    document.body.innerHTML = `<div style="opacity: 0"><input id="a"></div>
      <div aria-hidden="true"><input id="b"></div>
      <input id="c" style="opacity: 0"><input id="d">`;
    const all = () =>
      ["#a", "#b", "#c", "#d"].flatMap((id) => [
        visible(box(id)),
        visibleForCode(box(id)),
        visibleForCode(box(id), true),
      ]);
    expect(look(() => [all(), all()])).toEqual([all(), all()]);
  });

  it("reads the same labels as outside a look", () => {
    document.body.innerHTML = `<label for="x">One</label>
      <label>Two <input id="x"></label><label for="x">Three</label>`;
    const texts = () =>
      ariaAndLabelTexts(box())
        .map((t) => t.trim())
        .sort();
    expect(look(texts)).toEqual(texts());
  });
});
