import {
  type CharsGeneratorOptions,
  GeneratorMode,
  generatePasswordChars,
  generatePasswordWords,
  WordSeparator,
  type WordsGeneratorOptions,
} from "@zarkey/native";
import { useCallback, useEffect, useState } from "react";
import { Button } from "../../components/button";
import { ChoiceChips } from "../../components/choice-chips";
import { Group } from "../../components/group";
import { SampleCard } from "../../components/sample-card";
import { Segmented } from "../../components/segmented";
import { SettingCard } from "../../components/setting-card";
import { Slider } from "../../components/slider";
import { SwitchRow } from "../../components/switch-row";
import { readSettings } from "../../lib/files";

const SEPARATORS: { label: string; value: WordSeparator }[] = [
  { label: "Hyphen", value: WordSeparator.Hyphen },
  { label: "Dot", value: WordSeparator.Dot },
  { label: "Space", value: WordSeparator.Space },
  { label: "Underscore", value: WordSeparator.Underscore },
];

type GeneratorPanelProps = {
  /** The panel starts again from the saved generator settings each time this turns true. */
  visible: boolean;
  /** Called with every new password; the changes made here are never saved to the settings. */
  onSample: (password: string) => void;
};

/**
 * The password generator controls (sample with Regenerate, Characters or Words, length, switches),
 * started from the saved generator settings. Used by the Generate password sheets in the app and
 * over another app's sign-up screen.
 */
export function GeneratorPanel({ visible, onSample }: GeneratorPanelProps) {
  const [mode, setMode] = useState<GeneratorMode>(GeneratorMode.Chars);
  const [chars, setChars] = useState<CharsGeneratorOptions | null>(null);
  const [words, setWords] = useState<WordsGeneratorOptions | null>(null);
  const [sample, setSample] = useState("");

  useEffect(() => {
    if (!visible) return;
    const saved = readSettings().generator;
    setMode(saved.mode);
    setChars(saved.chars);
    setWords(saved.words);
  }, [visible]);

  const generate = useCallback(() => {
    try {
      if (mode === GeneratorMode.Chars && chars) {
        setSample(generatePasswordChars(chars));
      } else if (mode === GeneratorMode.Words && words) {
        setSample(generatePasswordWords(words));
      }
    } catch {
      // Options out of range keep the previous sample.
    }
  }, [mode, chars, words]);

  useEffect(() => {
    if (visible) generate();
  }, [visible, generate]);

  useEffect(() => {
    onSample(sample);
  }, [sample, onSample]);

  if (!chars || !words) return null;

  const isChars = mode === GeneratorMode.Chars;
  // Keep at least one kind of character switched on.
  const toggle = (key: "letters" | "digits" | "symbols", value: boolean) => {
    const next = { ...chars, [key]: value };
    if (next.letters || next.digits || next.symbols) setChars(next);
  };

  return (
    <>
      <SampleCard text={sample}>
        <Button
          variant="text"
          icon="sync"
          label="Regenerate"
          small
          onPress={generate}
        />
      </SampleCard>
      <Segmented
        options={["Characters", "Words"]}
        selected={isChars ? 0 : 1}
        onSelect={(index) =>
          setMode(index === 0 ? GeneratorMode.Chars : GeneratorMode.Words)
        }
      />
      {isChars ? (
        <>
          <SettingCard>
            <Slider
              label="Length"
              min={8}
              max={64}
              value={chars.length}
              onChange={(length) => setChars({ ...chars, length })}
            />
          </SettingCard>
          <Group>
            <SwitchRow
              icon="note"
              title="Letters"
              value={chars.letters}
              onValueChange={(value) => toggle("letters", value)}
            />
            <SwitchRow
              icon="dice"
              title="Digits"
              value={chars.digits}
              onValueChange={(value) => toggle("digits", value)}
            />
            <SwitchRow
              icon="key"
              title="Symbols"
              value={chars.symbols}
              onValueChange={(value) => toggle("symbols", value)}
            />
          </Group>
        </>
      ) : (
        <>
          <SettingCard>
            <Slider
              label="Number of words"
              min={3}
              max={8}
              value={words.count}
              onChange={(count) => setWords({ ...words, count })}
            />
          </SettingCard>
          <SettingCard title="Separator">
            <ChoiceChips
              options={SEPARATORS.map((item) => item.label)}
              selected={
                SEPARATORS.find((item) => item.value === words.separator)
                  ?.label ?? "Hyphen"
              }
              onSelect={(label) => {
                const found = SEPARATORS.find((item) => item.label === label);
                if (found) setWords({ ...words, separator: found.value });
              }}
            />
          </SettingCard>
          <Group>
            <SwitchRow
              icon="note"
              title="Capitalise words"
              value={words.capitalize}
              onValueChange={(capitalize) => setWords({ ...words, capitalize })}
            />
            <SwitchRow
              icon="dice"
              title="Add a number"
              value={words.addNumber}
              onValueChange={(addNumber) => setWords({ ...words, addNumber })}
            />
          </Group>
        </>
      )}
    </>
  );
}
