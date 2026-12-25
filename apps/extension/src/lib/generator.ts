// The extension's password generator. It follows the same rules as the phone's
// generator in core/crates/core/src/generator.rs.
//
// eff_large_wordlist.txt is a copy of the EFF large wordlist (7776 words), one
// per line, without the dice numbers. From https://www.eff.org/dice, licensed
// CC BY 3.0 US. It is kept here so the extension builds on its own.

import wordlistText from "./eff_large_wordlist.txt?raw";

const LETTERS = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ";
const DIGITS = "0123456789";
const SYMBOLS = "!@#$%^&*-_=+?.,:;";

export const CHARS_MIN_LENGTH = 8;
export const CHARS_MAX_LENGTH = 64;
export const WORDS_MIN_COUNT = 3;
export const WORDS_MAX_COUNT = 8;

const SEPARATORS = {
  hyphen: "-",
  dot: ".",
  space: " ",
  underscore: "_",
} as const;

export type Separator = keyof typeof SEPARATORS;

export interface CharsOptions {
  length: number;
  letters: boolean;
  digits: boolean;
  symbols: boolean;
}

export interface WordsOptions {
  count: number;
  separator: Separator;
  capitalize: boolean;
  /** Append one random digit to one random word. */
  addNumber: boolean;
}

/** What gets saved: the chosen mode and the options of both modes. */
export interface GeneratorOptions {
  mode: "chars" | "words";
  chars: CharsOptions;
  words: WordsOptions;
}

export const DEFAULT_OPTIONS: Readonly<GeneratorOptions> = {
  mode: "chars",
  chars: { length: 20, letters: true, digits: true, symbols: true },
  words: {
    count: 4,
    separator: "hyphen",
    capitalize: false,
    addNumber: false,
  },
};

function isWholeBetween(
  value: unknown,
  min: number,
  max: number,
): value is number {
  return (
    typeof value === "number" &&
    Number.isInteger(value) &&
    value >= min &&
    value <= max
  );
}

function isSeparator(value: unknown): value is Separator {
  return typeof value === "string" && Object.hasOwn(SEPARATORS, value);
}

function record(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null
    ? (value as Record<string, unknown>)
    : {};
}

function flag(value: unknown, fallback: boolean): boolean {
  return typeof value === "boolean" ? value : fallback;
}

/** Turns stored data into valid options, field by field. */
export function parseOptions(stored: unknown): GeneratorOptions {
  const root = record(stored);
  const chars = record(root.chars);
  const words = record(root.words);
  const defaults = DEFAULT_OPTIONS;

  let kinds = {
    letters: flag(chars.letters, defaults.chars.letters),
    digits: flag(chars.digits, defaults.chars.digits),
    symbols: flag(chars.symbols, defaults.chars.symbols),
  };
  if (!(kinds.letters || kinds.digits || kinds.symbols)) {
    const { letters, digits, symbols } = defaults.chars;
    kinds = { letters, digits, symbols };
  }

  return {
    mode:
      root.mode === "chars" || root.mode === "words"
        ? root.mode
        : defaults.mode,
    chars: {
      length: isWholeBetween(chars.length, CHARS_MIN_LENGTH, CHARS_MAX_LENGTH)
        ? chars.length
        : defaults.chars.length,
      ...kinds,
    },
    words: {
      count: isWholeBetween(words.count, WORDS_MIN_COUNT, WORDS_MAX_COUNT)
        ? words.count
        : defaults.words.count,
      separator: isSeparator(words.separator)
        ? words.separator
        : defaults.words.separator,
      capitalize: flag(words.capitalize, defaults.words.capitalize),
      addNumber: flag(words.addNumber, defaults.words.addNumber),
    },
  };
}

/** A uniform random integer from 0 to `limit - 1`. */
function randomBelow(limit: number): number {
  const range = 2 ** 32;
  // Values from here up would favour the low results, so they are redrawn.
  const cutoff = range - (range % limit);
  const buffer = new Uint32Array(1);
  let value: number;
  do {
    crypto.getRandomValues(buffer);
    value = buffer[0];
  } while (value >= cutoff);
  return value % limit;
}

function pick(set: string): string {
  return set[randomBelow(set.length)];
}

/** Random characters, with at least one from every enabled kind. */
function generateChars(options: CharsOptions): string {
  if (!isWholeBetween(options.length, CHARS_MIN_LENGTH, CHARS_MAX_LENGTH)) {
    throw new Error(
      `length must be ${CHARS_MIN_LENGTH} to ${CHARS_MAX_LENGTH}`,
    );
  }
  const kinds = [
    options.letters ? LETTERS : "",
    options.digits ? DIGITS : "",
    options.symbols ? SYMBOLS : "",
  ].filter(Boolean);
  if (kinds.length === 0) {
    throw new Error("choose at least one kind of character");
  }
  const all = kinds.join("");

  const chars = kinds.map(pick);
  while (chars.length < options.length) {
    chars.push(pick(all));
  }
  // Fisher-Yates, so the guaranteed characters can land anywhere.
  for (let i = chars.length - 1; i > 0; i -= 1) {
    const j = randomBelow(i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join("");
}

/** Random words from the EFF large wordlist. */
function generateWords(options: WordsOptions): string {
  if (!isWholeBetween(options.count, WORDS_MIN_COUNT, WORDS_MAX_COUNT)) {
    throw new Error(
      `word count must be ${WORDS_MIN_COUNT} to ${WORDS_MAX_COUNT}`,
    );
  }
  if (!isSeparator(options.separator)) {
    throw new Error("unknown separator");
  }
  const list = wordlistText.split(/\r?\n/).filter(Boolean);
  const words = Array.from({ length: options.count }, () => {
    const word = list[randomBelow(list.length)];
    return options.capitalize
      ? word.charAt(0).toUpperCase() + word.slice(1)
      : word;
  });
  if (options.addNumber) {
    const index = randomBelow(words.length);
    words[index] += pick(DIGITS);
  }
  return words.join(SEPARATORS[options.separator]);
}

/** A new password in the chosen mode. Throws when that mode's options are bad. */
export function generatePassword(options: GeneratorOptions): string {
  return options.mode === "words"
    ? generateWords(options.words)
    : generateChars(options.chars);
}
