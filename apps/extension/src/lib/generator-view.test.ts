import { beforeEach, describe, expect, it, vi } from "vitest";
import { mountGenerator } from "../entrypoints/popup/generator-view.ts";
import { DEFAULT_OPTIONS, type GeneratorOptions } from "./generator.ts";
import { loadOptions, saveOptions } from "./generator-options.ts";
import { memoryArea } from "./test-utils.ts";

let root: HTMLElement;
const save = vi.fn((_options: GeneratorOptions) => {});

beforeEach(() => {
  save.mockClear();
  document.body.innerHTML = "<div></div>";
  root = document.body.firstElementChild as HTMLElement;
});

function find<T extends HTMLElement = HTMLElement>(selector: string): T {
  const el = root.querySelector<T>(selector);
  if (!el) {
    throw new Error(`no ${selector}`);
  }
  return el;
}

const sample = () => find(".zk-sample__text").textContent ?? "";
const toggle = (name: string) => find(`[role="switch"][data-value="${name}"]`);
const press = (gen: string, value: string) =>
  find(`[data-gen="${gen}"][data-value="${value}"]`).click();

describe("the generator screen", () => {
  it("starts with 20 characters of every kind and saves nothing yet", () => {
    const generator = mountGenerator(root, DEFAULT_OPTIONS, save);
    expect(sample()).toHaveLength(20);
    expect(generator.password()).toBe(sample());
    expect(find<HTMLInputElement>("#gen-range").value).toBe("20");
    expect(find("label[for=gen-range] span").textContent).toBe("Length");
    for (const name of ["letters", "digits", "symbols"]) {
      expect(toggle(name).getAttribute("aria-checked")).toBe("true");
    }
    expect(save).not.toHaveBeenCalled();
  });

  it("keeps the same slider while it is moved", () => {
    mountGenerator(root, DEFAULT_OPTIONS, save);
    const slider = find<HTMLInputElement>("#gen-range");
    slider.focus();
    for (const value of ["21", "40"]) {
      slider.value = value;
      slider.dispatchEvent(new Event("input", { bubbles: true }));
    }
    expect(find("#gen-range")).toBe(slider);
    expect(document.activeElement).toBe(slider);
    expect(sample()).toHaveLength(40);
    expect(find(".zk-sl__top b").textContent).toBe("40");
    expect(save.mock.lastCall?.[0].chars.length).toBe(40);
  });

  it("leaves at least one kind of character on", () => {
    mountGenerator(root, DEFAULT_OPTIONS, save);
    toggle("letters").click();
    toggle("symbols").click();
    expect(toggle("digits").getAttribute("aria-disabled")).toBe("true");
    toggle("digits").click();
    expect(toggle("digits").getAttribute("aria-checked")).toBe("true");
    expect(sample()).toMatch(/^\d{20}$/);
  });

  it("changes to words, with separators and switches", () => {
    mountGenerator(root, DEFAULT_OPTIONS, save);
    press("mode", "words");
    expect(document.activeElement).toBe(
      find('[data-gen="mode"][data-value="words"]'),
    );
    expect(find("label[for=gen-range] span").textContent).toBe(
      "Number of words",
    );
    press("separator", "dot");
    expect(sample().split(".")).toHaveLength(4);
    expect(find('[data-value="dot"]').getAttribute("aria-pressed")).toBe(
      "true",
    );
    toggle("addNumber").click();
    expect(sample()).toMatch(/\d/);
    expect(save.mock.lastCall?.[0]).toMatchObject({
      mode: "words",
      words: { separator: "dot", addNumber: true },
    });
  });

  it("makes a new password on Regenerate", () => {
    mountGenerator(root, DEFAULT_OPTIONS, save);
    const first = sample();
    find('[data-gen="regenerate"]').click();
    expect(sample()).not.toBe(first);
  });

  it("remembers the options and never the password", async () => {
    const local = memoryArea();
    vi.stubGlobal("chrome", { storage: { local } });
    expect(await loadOptions()).toEqual(DEFAULT_OPTIONS);
    const generator = mountGenerator(root, DEFAULT_OPTIONS, (next) => {
      void saveOptions(next);
    });
    press("mode", "words");
    expect((await loadOptions()).mode).toBe("words");
    expect(JSON.stringify(local.data)).not.toContain(generator.password());
  });
});
