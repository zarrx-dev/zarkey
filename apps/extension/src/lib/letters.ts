/** Two letters for a username: the first of its first and last word. */
export function letters(username: string): string {
  const words: string[] = [
    ...(username.split("@")[0].match(/[\p{L}\p{N}]+/gu) ?? []),
  ];
  const [first = username, ...rest] = words;
  const last = rest.at(-1);
  const two = last ? `${first[0]}${last[0]}` : first.slice(0, 2);
  return two.toLowerCase();
}
