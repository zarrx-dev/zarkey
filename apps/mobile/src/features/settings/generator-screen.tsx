import {
  GeneratorMode,
  generatePasswordChars,
  generatePasswordWords,
} from "@zarkey/native";
import * as Clipboard from "expo-clipboard";
import { useMemo, useState } from "react";
import { Button } from "../../components/button";
import { Group } from "../../components/group";
import { SampleCard } from "../../components/sample-card";
import { Segmented } from "../../components/segmented";
import { SettingCard } from "../../components/setting-card";
import { SettingRow } from "../../components/setting-row";
import { Slider } from "../../components/slider";
import { Snackbar } from "../../components/snackbar";
import { SwitchRow } from "../../components/switch-row";
import { useSettings } from "../../lib/settings";
import { labelOf, separatorOptions } from "./format";
import { OptionSheet } from "./option-sheet";
import { Body, PageFrame } from "./page-frame";

export function GeneratorScreen() {
  const { settings, update } = useSettings();
  const { generator } = settings;
  const { chars, words } = generator;
  const [nonce, setNonce] = useState(0);
  const [copied, setCopied] = useState(false);
  const [separatorOpen, setSeparatorOpen] = useState(false);
  const isChars = generator.mode === GeneratorMode.Chars;

  // biome-ignore lint/correctness/useExhaustiveDependencies: nonce asks for a fresh sample
  const sample = useMemo(() => {
    try {
      return isChars
        ? generatePasswordChars(chars)
        : generatePasswordWords(words);
    } catch {
      return "";
    }
  }, [isChars, chars, words, nonce]);

  const setChars = (patch: Partial<typeof chars>) => {
    const next = { ...chars, ...patch };
    if (!next.letters && !next.digits && !next.symbols) return;
    update({ generator: { ...generator, chars: next } });
  };
  const setWords = (patch: Partial<typeof words>) =>
    update({ generator: { ...generator, words: { ...words, ...patch } } });

  const copy = async () => {
    await Clipboard.setStringAsync(sample);
    setCopied(true);
  };

  return (
    <PageFrame
      title="Password generator"
      overlay={
        <>
          <Snackbar
            visible={copied}
            text="Copied"
            onDismiss={() => setCopied(false)}
          />
          <OptionSheet
            visible={separatorOpen}
            title="Separator"
            options={separatorOptions}
            value={words.separator}
            onSelect={(separator) => setWords({ separator })}
            onClose={() => setSeparatorOpen(false)}
          />
        </>
      }
    >
      <Body>
        <SampleCard text={sample}>
          <Button
            variant="text"
            icon="sync"
            label="Regenerate"
            small
            onPress={() => setNonce(nonce + 1)}
          />
          <Button
            variant="text"
            icon="copy"
            label="Copy"
            small
            onPress={() => void copy()}
          />
        </SampleCard>
        <Segmented
          options={["Characters", "Words"]}
          selected={isChars ? 0 : 1}
          onSelect={(index) =>
            update({
              generator: {
                ...generator,
                mode: index === 0 ? GeneratorMode.Chars : GeneratorMode.Words,
              },
            })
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
                onChange={(length) => setChars({ length })}
              />
            </SettingCard>
            <Group>
              <SwitchRow
                icon="note"
                title="Letters"
                value={chars.letters}
                onValueChange={(letters) => setChars({ letters })}
              />
              <SwitchRow
                icon="dice"
                title="Digits"
                value={chars.digits}
                onValueChange={(digits) => setChars({ digits })}
              />
              <SwitchRow
                icon="key"
                title="Symbols"
                value={chars.symbols}
                onValueChange={(symbols) => setChars({ symbols })}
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
                onChange={(count) => setWords({ count })}
              />
            </SettingCard>
            <Group>
              <SettingRow
                icon="link"
                title="Separator"
                value={labelOf(separatorOptions, words.separator)}
                onPress={() => setSeparatorOpen(true)}
              />
              <SwitchRow
                icon="note"
                title="Capitalise words"
                value={words.capitalize}
                onValueChange={(capitalize) => setWords({ capitalize })}
              />
              <SwitchRow
                icon="dice"
                title="Add a number"
                value={words.addNumber}
                onValueChange={(addNumber) => setWords({ addNumber })}
              />
            </Group>
          </>
        )}
      </Body>
    </PageFrame>
  );
}
