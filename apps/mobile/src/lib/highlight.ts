export type TextPart = { text: string; mark: boolean };

/** Splits `text` around the first place each word appears, without case. */
export function markParts(text: string, words: string[]): TextPart[] {
  const lower = text.toLowerCase();
  const ranges: [number, number][] = [];
  for (const word of words) {
    const at = word ? lower.indexOf(word.toLowerCase()) : -1;
    if (at >= 0) ranges.push([at, at + word.length]);
  }
  ranges.sort((a, b) => a[0] - b[0]);
  const parts: TextPart[] = [];
  let done = 0;
  for (const [start, end] of ranges) {
    if (end <= done) continue;
    const from = Math.max(start, done);
    if (from > done) parts.push({ text: text.slice(done, from), mark: false });
    const last = parts.at(-1);
    // Words that touch or overlap make one mark.
    if (last?.mark) last.text += text.slice(from, end);
    else parts.push({ text: text.slice(from, end), mark: true });
    done = end;
  }
  if (done < text.length) parts.push({ text: text.slice(done), mark: false });
  return parts;
}
