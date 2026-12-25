import { type GeneratorOptions, parseOptions } from "./generator.ts";

/** The last generator options used in this browser. Never a password. */
export const GENERATOR_KEY = "generatorOptions";

export async function loadOptions(): Promise<GeneratorOptions> {
  const stored = await chrome.storage.local.get(GENERATOR_KEY);
  return parseOptions(stored[GENERATOR_KEY]);
}

export async function saveOptions(options: GeneratorOptions): Promise<void> {
  await chrome.storage.local.set({ [GENERATOR_KEY]: options });
}
