import {
  CHARS_MAX_LENGTH,
  CHARS_MIN_LENGTH,
  type GeneratorOptions,
  generatePassword,
  type Separator,
  WORDS_MAX_COUNT,
  WORDS_MIN_COUNT,
} from "../../lib/generator.ts";
import { icon } from "./icons.ts";

const MODES = [
  ["chars", "Characters"],
  ["words", "Words"],
] as const;

const SEPARATOR_LABELS: readonly (readonly [Separator, string])[] = [
  ["hyphen", "Hyphen"],
  ["dot", "Dot"],
  ["space", "Space"],
  ["underscore", "Underscore"],
];

const KINDS = [
  ["letters", "Letters"],
  ["digits", "Digits"],
  ["symbols", "Symbols"],
] as const;

const WORD_SWITCHES = [
  ["capitalize", "Capitalise words"],
  ["addNumber", "Add a number"],
] as const;

/** Smaller sizes for a password that needs more than two lines at the usual one. */
const LONG_SIZES = [17, 16, 15, 14];

function overflows(el: Element): boolean {
  return el.scrollHeight > el.clientHeight;
}

/** Shows the whole password: two lines as usual, else three of smaller text. */
function fitSample(sample: HTMLElement): void {
  sample.classList.remove("zk-sample__text--long");
  sample.style.fontSize = "";
  if (!overflows(sample)) {
    return;
  }
  sample.classList.add("zk-sample__text--long");
  for (const size of LONG_SIZES) {
    sample.style.fontSize = `${size}px`;
    if (!overflows(sample)) {
      return;
    }
  }
}

export interface Generator {
  /** The password on show. */
  password(): string;
}

function range(options: GeneratorOptions) {
  return options.mode === "chars"
    ? {
        label: "Length",
        min: CHARS_MIN_LENGTH,
        max: CHARS_MAX_LENGTH,
        value: options.chars.length,
      }
    : {
        label: "Number of words",
        min: WORDS_MIN_COUNT,
        max: WORDS_MAX_COUNT,
        value: options.words.count,
      };
}

function switchRow(name: string, label: string): string {
  return `<button type="button" class="zk-swrow" role="switch" data-gen="switch" data-value="${name}"><span class="zk-row__title">${label}</span><span class="zk-sw" aria-hidden="true"><i></i></span></button>`;
}

function markup(options: GeneratorOptions): string {
  const { label, min, max, value } = range(options);
  const modes = MODES.map(
    ([mode, text]) =>
      `<button type="button" class="zk-seg" data-gen="mode" data-value="${mode}" aria-pressed="${mode === options.mode}">${icon("check")}${text}</button>`,
  ).join("");
  const separators =
    options.mode === "words"
      ? `<div class="zk-choice" role="group" aria-label="Separator">${SEPARATOR_LABELS.map(
          ([separator, text]) =>
            `<button type="button" class="zk-fchip" data-gen="separator" data-value="${separator}" aria-pressed="${separator === options.words.separator}">${text}</button>`,
        ).join("")}</div>`
      : "";
  const switches = (options.mode === "chars" ? KINDS : WORD_SWITCHES)
    .map(([name, text]) => switchRow(name, text))
    .join("");
  return `<div class="zk-sample"><div class="zk-sample__text"></div><div class="zk-sample__actions"><button type="button" class="zk-btn zk-btn--text zk-btn--small" data-gen="regenerate">${icon("sync")}Regenerate</button></div></div><div class="zk-segmented" role="group" aria-label="Password type">${modes}</div><div class="zk-card"><label class="zk-sl__top" for="gen-range"><span>${label}</span><b aria-hidden="true">${value}</b></label><input class="zk-range" id="gen-range" type="range" min="${min}" max="${max}" step="1" value="${value}"></div>${separators}<div>${switches}</div><button type="button" class="zk-btn zk-btn--filled zk-btn--lg zk-btn--full" data-action="use-password">Use password</button>`;
}

/**
 * The generator's controls, drawn into `root` and updated in place, so the
 * slider is never rebuilt under the pointer. The password lives here and in the
 * sample only; `save` gets the options each time they change.
 */
export function mountGenerator(
  root: HTMLElement,
  initial: GeneratorOptions,
  save: (options: GeneratorOptions) => void,
): Generator {
  let options = initial;
  let password = "";

  const all = (gen: string) => [
    ...root.querySelectorAll<HTMLElement>(`[data-gen="${gen}"]`),
  ];

  function regenerate(): void {
    password = generatePassword(options);
    const sample = root.querySelector<HTMLElement>(".zk-sample__text");
    if (sample) {
      sample.textContent = password;
      fitSample(sample);
    }
  }

  /** Brings the controls in line with the options, without replacing them. */
  function sync(): void {
    const { min, max, value } = range(options);
    const slider = root.querySelector<HTMLInputElement>("#gen-range");
    const shown = root.querySelector(".zk-sl__top b");
    if (slider && shown) {
      shown.textContent = String(value);
      slider.style.setProperty(
        "--p",
        `${Math.round((100 * (value - min)) / (max - min))}%`,
      );
    }
    for (const el of all("separator")) {
      el.setAttribute(
        "aria-pressed",
        String(el.dataset.value === options.words.separator),
      );
    }
    const on: Record<string, boolean> =
      options.mode === "chars"
        ? {
            letters: options.chars.letters,
            digits: options.chars.digits,
            symbols: options.chars.symbols,
          }
        : {
            capitalize: options.words.capitalize,
            addNumber: options.words.addNumber,
          };
    const onCount = Object.values(on).filter(Boolean).length;
    for (const el of all("switch")) {
      const checked = on[el.dataset.value ?? ""] === true;
      el.setAttribute("aria-checked", String(checked));
      // The last kind of character cannot be turned off.
      el.setAttribute(
        "aria-disabled",
        String(options.mode === "chars" && checked && onCount === 1),
      );
    }
  }

  function change(next: GeneratorOptions): void {
    options = next;
    sync();
    regenerate();
    save(options);
  }

  function draw(): void {
    root.innerHTML = markup(options);
    sync();
    regenerate();
  }

  root.addEventListener("input", (event) => {
    const value = Number((event.target as HTMLInputElement).value);
    change(
      options.mode === "chars"
        ? { ...options, chars: { ...options.chars, length: value } }
        : { ...options, words: { ...options.words, count: value } },
    );
  });

  root.addEventListener("click", (event) => {
    const target = (event.target as HTMLElement).closest<HTMLElement>(
      "[data-gen]",
    );
    if (!target) {
      return;
    }
    const value = target.dataset.value ?? "";
    switch (target.dataset.gen) {
      case "regenerate":
        regenerate();
        return;
      case "mode": {
        if (value === options.mode) {
          return;
        }
        // The two modes have different controls.
        options = { ...options, mode: value as GeneratorOptions["mode"] };
        save(options);
        draw();
        root
          .querySelector<HTMLElement>(
            `[data-gen="mode"][data-value="${value}"]`,
          )
          ?.focus();
        return;
      }
      case "separator":
        change({
          ...options,
          words: { ...options.words, separator: value as Separator },
        });
        return;
      case "switch": {
        if (target.getAttribute("aria-disabled") === "true") {
          return;
        }
        const checked = target.getAttribute("aria-checked") !== "true";
        change(
          options.mode === "chars"
            ? { ...options, chars: { ...options.chars, [value]: checked } }
            : { ...options, words: { ...options.words, [value]: checked } },
        );
      }
    }
  });

  draw();
  return { password: () => password };
}
