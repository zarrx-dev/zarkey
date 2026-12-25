import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  type CharsOptions,
  DEFAULT_OPTIONS,
  type GeneratorOptions,
  generatePassword,
  parseOptions,
  type Separator,
  type WordsOptions,
} from "./generator.ts";

const SYMBOLS = "!@#$%^&*-_=+?.,:;";
const copy = resolve(import.meta.dirname, "eff_large_wordlist.txt");
const original = resolve(
  import.meta.dirname,
  "../../../../core/crates/core/src/eff_large_wordlist.txt",
);
const list = readFileSync(copy, "utf8").split("\n").filter(Boolean);

function chars(over: Partial<CharsOptions> = {}): string {
  return generatePassword({
    ...DEFAULT_OPTIONS,
    mode: "chars",
    chars: { ...DEFAULT_OPTIONS.chars, ...over },
  });
}

function words(over: Partial<WordsOptions> = {}): string {
  return generatePassword({
    ...DEFAULT_OPTIONS,
    mode: "words",
    words: { ...DEFAULT_OPTIONS.words, ...over },
  });
}

/** Makes `getRandomValues` return these values in turn. */
function draws(...values: number[]) {
  return vi.spyOn(crypto, "getRandomValues").mockImplementation((array) => {
    const next = values.shift();
    if (next === undefined) {
      throw new Error("no more random values");
    }
    (array as Uint32Array)[0] = next;
    return array;
  });
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("wordlist", () => {
  it("is a byte for byte copy of the core list", () => {
    expect(readFileSync(copy).equals(readFileSync(original))).toBe(true);
  });

  it("is the full EFF list", () => {
    expect(list).toHaveLength(7776);
    expect(list[0]).toBe("abacus");
    expect(list[7775]).toBe("zoom");
  });
});

describe("generatePassword with characters", () => {
  it("has the length and every enabled kind", () => {
    for (const length of [8, 9, 20, 64]) {
      for (let i = 0; i < 200; i += 1) {
        const pw = chars({ length });
        expect(pw).toHaveLength(length);
        expect(pw).toMatch(/[a-zA-Z]/);
        expect(pw).toMatch(/[0-9]/);
        expect([...pw].some((c) => SYMBOLS.includes(c))).toBe(true);
      }
    }
  });

  it("leaves disabled kinds out", () => {
    for (let i = 0; i < 100; i += 1) {
      expect(chars({ length: 12, letters: false, symbols: false })).toMatch(
        /^[0-9]{12}$/,
      );
      expect(chars({ length: 12, digits: false, symbols: false })).toMatch(
        /^[a-zA-Z]{12}$/,
      );
      expect(chars({ length: 12, letters: false })).not.toMatch(/[a-zA-Z]/);
    }
  });

  it("rejects bad options", () => {
    for (const length of [7, 65, 8.5, Number.NaN]) {
      expect(() => chars({ length })).toThrow("length");
    }
    expect(() =>
      chars({ letters: false, digits: false, symbols: false }),
    ).toThrow("at least one kind");
  });

  it("does not repeat itself", () => {
    expect(chars()).not.toBe(chars());
  });

  it("redraws a value from the biased tail", () => {
    // 2^32 is not a multiple of 10: the last 6 values would favour 0 to 5.
    const cutoff = 2 ** 32 - 6;
    // Eight digits, then seven shuffle steps that each leave the place alone.
    const spy = draws(
      cutoff,
      2 ** 32 - 1,
      cutoff - 1,
      1,
      2,
      3,
      4,
      5,
      6,
      7,
      7,
      6,
      5,
      4,
      3,
      2,
      1,
    );
    const pw = chars({ length: 8, letters: false, symbols: false });
    expect(pw).toBe("91234567");
    expect(spy).toHaveBeenCalledTimes(17);
  });
});

describe("generatePassword with words", () => {
  const separators: [Separator, string][] = [
    ["hyphen", "-"],
    ["dot", "."],
    ["space", " "],
    ["underscore", "_"],
  ];

  it("joins the chosen number of words with the separator", () => {
    for (let count = 3; count <= 8; count += 1) {
      for (const [separator, text] of separators) {
        // A few EFF words contain a hyphen, so that one is checked below.
        if (separator === "hyphen") {
          continue;
        }
        const parts = words({ count, separator }).split(text);
        expect(parts).toHaveLength(count);
        for (const part of parts) {
          expect(list).toContain(part);
        }
      }
    }
  });

  it("joins with a hyphen by default", () => {
    draws(0, 1, 7775);
    expect(words({ count: 3 })).toBe("abacus-abdomen-zoom");
  });

  it("capitalises and adds one digit", () => {
    for (let i = 0; i < 100; i += 1) {
      const pw = words({
        count: 5,
        separator: "space",
        capitalize: true,
        addNumber: true,
      });
      const parts = pw.split(" ");
      expect(parts).toHaveLength(5);
      for (const part of parts) {
        expect(part).toMatch(/^[A-Z][a-z-]*[0-9]?$/);
      }
      expect(pw.match(/[0-9]/g)).toHaveLength(1);
    }
    expect(words()).not.toMatch(/[0-9A-Z]/);
  });

  it("puts the digit on the drawn word", () => {
    draws(0, 7775, 0, 1, 9);
    expect(words({ count: 3, addNumber: true })).toBe("abacus-zoom9-abacus");
  });

  it("rejects bad options", () => {
    for (const count of [0, 2, 9, 3.5]) {
      expect(() => words({ count })).toThrow("word count");
    }
    expect(() => words({ separator: "tab" as Separator })).toThrow("separator");
  });
});

describe("parseOptions", () => {
  it("has the phone's defaults", () => {
    const defaults: GeneratorOptions = {
      mode: "chars",
      chars: { length: 20, letters: true, digits: true, symbols: true },
      words: {
        count: 4,
        separator: "hyphen",
        capitalize: false,
        addNumber: false,
      },
    };
    for (const stored of [undefined, null, 5, "words", [], {}]) {
      expect(parseOptions(stored)).toEqual(defaults);
    }
  });

  it("keeps valid options", () => {
    const stored: GeneratorOptions = {
      mode: "words",
      chars: { length: 64, letters: false, digits: true, symbols: false },
      words: {
        count: 8,
        separator: "dot",
        capitalize: true,
        addNumber: true,
      },
    };
    expect(parseOptions(stored)).toEqual(stored);
  });

  it("falls back field by field", () => {
    expect(
      parseOptions({
        mode: "other",
        chars: { length: 7, letters: "no", digits: false },
        words: { count: 9, separator: "toString", capitalize: true },
      }),
    ).toEqual({
      mode: "chars",
      chars: { length: 20, letters: true, digits: false, symbols: true },
      words: {
        count: 4,
        separator: "hyphen",
        capitalize: true,
        addNumber: false,
      },
    });
  });

  it("turns every kind back on when none is enabled", () => {
    const options = parseOptions({
      chars: { length: 12, letters: false, digits: false, symbols: false },
    });
    expect(options.chars).toEqual({
      length: 12,
      letters: true,
      digits: true,
      symbols: true,
    });
  });
});
