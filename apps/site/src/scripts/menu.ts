/** Mobile menu: the nav links drop down under the bar. Escape and a click outside close it. */

const NARROW = window.matchMedia("(max-width: 719px)");

export function initMenu(): void {
  const header = document.querySelector<HTMLElement>("[data-site-header]");
  const button = header?.querySelector<HTMLButtonElement>("[data-menu-button]");
  const nav = header?.querySelector<HTMLElement>("#site-nav");
  if (!header || !button || !nav) return;
  // The docs open their own drawer (see src/scripts/docs-menu.ts).
  if (header.dataset["drawer"]) return;

  const setOpen = (open: boolean, returnFocus = false): void => {
    header.dataset["open"] = String(open);
    button.setAttribute("aria-expanded", String(open));
    button.setAttribute("aria-label", open ? "Close menu" : "Menu");
    if (!open && returnFocus) button.focus();
  };

  button.addEventListener("click", () => {
    setOpen(button.getAttribute("aria-expanded") !== "true");
  });

  document.addEventListener("keydown", (event) => {
    if (
      event.key === "Escape" &&
      button.getAttribute("aria-expanded") === "true"
    ) {
      setOpen(false, true);
    }
  });

  document.addEventListener("click", (event) => {
    if (button.getAttribute("aria-expanded") !== "true") return;
    if (event.target instanceof Node && !header.contains(event.target))
      setOpen(false);
  });

  // Leaving a link by keyboard, past the last one, closes the panel.
  nav.addEventListener("focusout", (event) => {
    const next = event.relatedTarget;
    if (
      button.getAttribute("aria-expanded") === "true" &&
      next instanceof Node &&
      !header.contains(next)
    ) {
      setOpen(false);
    }
  });

  // Back to a wide layout: the links are in the bar again, so reset the panel.
  NARROW.addEventListener("change", (event) => {
    if (!event.matches) setOpen(false);
  });
}
