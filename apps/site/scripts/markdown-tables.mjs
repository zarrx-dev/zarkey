/**
 * Markdown tables, built to be readable on a phone: every table is wrapped in `.tablewrap`, and each body
 * cell after the first gets `data-label` with its column heading. On narrow screens the CSS turns each row
 * into a small card and shows that label above the value (see `.tablewrap` in src/styles/components.css).
 *
 * This is a plain Sätteri HTML plugin added to the Markdown processor Astro already uses, so it needs no
 * extra package. It runs for every Markdown file: docs and legal pages.
 */

function textOf(node) {
  if (node.type === "text") return node.value;
  return (node.children ?? []).map(textOf).join("");
}

function childElements(node, tagName) {
  return (node.children ?? []).filter(
    (child) => child.type === "element" && child.tagName === tagName,
  );
}

function headings(table) {
  const [thead] = childElements(table, "thead");
  const [row] = thead ? childElements(thead, "tr") : [];
  return row ? childElements(row, "th").map((th) => textOf(th).trim()) : [];
}

function tablePlugin() {
  return {
    name: "zarkey-tables",
    element: {
      filter: ["table"],
      visit(table, ctx) {
        const labels = headings(table);
        for (const body of childElements(table, "tbody")) {
          for (const row of childElements(body, "tr")) {
            childElements(row, "td").forEach((cell, index) => {
              if (index > 0 && labels[index]) {
                ctx.setProperty(cell, "data-label", labels[index]);
              }
            });
          }
        }
        return {
          type: "element",
          tagName: "div",
          properties: { class: "tablewrap" },
          children: [table],
        };
      },
    },
  };
}

/** Astro integration that adds the plugin to the Markdown processor. */
export function markdownTables() {
  return {
    name: "zarkey-markdown-tables",
    hooks: {
      "astro:config:setup": ({ config }) => {
        const options = config.markdown?.processor?.options;
        if (!Array.isArray(options?.hastPlugins)) {
          throw new Error(
            "markdown-tables: the Markdown processor takes no HTML plugins. Use the Sätteri processor.",
          );
        }
        options.hastPlugins.push(() => [tablePlugin()]);
      },
    },
  };
}
