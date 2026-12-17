/**
 * Contents lists: marks the section being read while the page scrolls, and closes the collapsed list
 * after a link is used. Without JavaScript the lists are plain links.
 */

/** Distance from the top of the window at which a heading counts as "reached". */
const READ_LINE = 120;

interface Entry {
  heading: HTMLElement;
  links: HTMLAnchorElement[];
}

function collect(): Entry[] {
  const byId = new Map<string, Entry>();
  for (const link of document.querySelectorAll<HTMLAnchorElement>(
    "[data-toc] a[href^='#']",
  )) {
    const id = decodeURIComponent(link.hash.slice(1));
    const heading = document.getElementById(id);
    if (!heading) continue;
    const entry = byId.get(id) ?? { heading, links: [] };
    entry.links.push(link);
    byId.set(id, entry);
  }
  return [...byId.values()].sort(
    (a, b) =>
      a.heading.getBoundingClientRect().top -
      b.heading.getBoundingClientRect().top,
  );
}

export function initToc(): void {
  const entries = collect();
  if (entries.length === 0) return;

  let current: Entry | undefined;
  let frame = 0;

  const mark = (next: Entry | undefined): void => {
    if (next === current) return;
    for (const link of current?.links ?? []) {
      link.classList.remove("is-on");
      link.removeAttribute("aria-current");
    }
    for (const link of next?.links ?? []) {
      link.classList.add("is-on");
      link.setAttribute("aria-current", "location");
    }
    current = next;
  };

  const update = (): void => {
    frame = 0;
    const atEnd =
      window.innerHeight + window.scrollY >=
      document.documentElement.scrollHeight - 2;
    let next: Entry | undefined;
    for (const entry of entries) {
      if (entry.heading.getBoundingClientRect().top <= READ_LINE) next = entry;
    }
    if (atEnd && window.scrollY > 0) next = entries.at(-1);
    mark(next);
  };

  const schedule = (): void => {
    if (!frame) frame = requestAnimationFrame(update);
  };

  window.addEventListener("scroll", schedule, { passive: true });
  window.addEventListener("resize", schedule);
  update();

  for (const details of document.querySelectorAll<HTMLDetailsElement>(
    "[data-toc] details",
  )) {
    details.addEventListener("click", (event) => {
      if (event.target instanceof Element && event.target.closest("a")) {
        details.open = false;
      }
    });
  }
}
