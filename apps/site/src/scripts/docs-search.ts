/**
 * The search button comes from Starlight with an aria-label while its visible text is "Search docs" plus the
 * shortcut hint, which fails the rule that a name must match the visible text. Let the name come from the
 * visible word instead and keep the hint out of it.
 */
export function initDocsSearch(): void {
  const button = document.querySelector<HTMLButtonElement>(
    "button[data-open-modal]",
  );
  const label = button?.querySelector("span");
  if (!button || !label) return;

  button.removeAttribute("aria-label");
  label.removeAttribute("aria-hidden");
  button.querySelector("kbd")?.setAttribute("aria-hidden", "true");
}
