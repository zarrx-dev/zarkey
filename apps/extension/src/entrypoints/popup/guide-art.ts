/** A phone picking a login, then asking for the fingerprint. Animated by style.css. */
function row(y: number, on: boolean): string {
  return `<g class="g-row${on ? " is-on" : ""}"><rect class="g-row__bg" x="40" y="${y}" width="80" height="24" rx="8"/><rect class="g-row__tile" x="45" y="${y + 5}" width="14" height="14" rx="4"/><rect class="g-row__line" x="65" y="${y + 9}" width="${on ? 40 : 32}" height="6" rx="3"/></g>`;
}

const FINGER =
  '<path d="M12 11v3c0 2.2.5 4.2 1.6 6"/><path d="M8.5 20.5c-.8-1.8-1-3.6-1-5.5v-4a4.5 4.5 0 0 1 9 0v3.5"/><path d="M4.5 17.5c-.3-1.2-.5-2.6-.5-4v-2.5a8 8 0 0 1 16 0v2"/><path d="M20 16.5c0 1.2 0 2.3-.4 3.5M16.5 18.5c.2.8.5 1.5.9 2.2"/>';

export function guideArt(): string {
  return `<div class="zk-guide-art"><svg viewBox="0 0 160 190" width="160" height="190" aria-hidden="true"><rect class="a-phone" x="30" y="5" width="100" height="180" rx="20"/><rect class="g-bar" x="66" y="16" width="28" height="5" rx="2.5"/>${row(34, true)}${row(62, false)}${row(90, false)}<circle class="g-ring" cx="106" cy="46" r="13"/><circle class="g-tap" cx="106" cy="46" r="6"/><g class="g-sheet"><rect class="g-sheet__bg" x="34" y="122" width="92" height="59" rx="16"/><g class="g-sheet__finger" transform="translate(62 133) scale(1.5)">${FINGER}</g></g></svg></div>`;
}
