/** Docs on a phone: the menu button swaps the page for the sidebar, which holds the docs pages and the site links. */

const NARROW = window.matchMedia("(max-width: 719px)");

export function initDocsMenu(): void {
  const button = document.querySelector<HTMLButtonElement>(
    "[data-site-header][data-drawer] [data-menu-button]",
  );
  const docs = document.querySelector<HTMLElement>("[data-docs]");
  if (!button || !docs) return;

  const setOpen = (open: boolean, returnFocus = false): void => {
    docs.dataset["menu"] = open ? "open" : "closed";
    button.setAttribute("aria-expanded", String(open));
    button.setAttribute("aria-label", open ? "Close menu" : "Menu");
    if (open) window.scrollTo({ top: 0 });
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

  NARROW.addEventListener("change", (event) => {
    if (!event.matches) setOpen(false);
  });
}
