// JavaScript packages, taken from the modules a bundler really put in its output.

import { existsSync, readFileSync, realpathSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import {
  filesToCheck,
  here,
  licenceFiles,
  makeEntry,
  overrideFor,
  readText,
} from "./lib.mjs";

const MARK = "node_modules/";

/**
 * The package a module path belongs to, with the directories between the module
 * and the package root (they can hold licences of vendored code).
 */
export function packageOfModule(path) {
  const at = path.lastIndexOf(MARK);
  if (at < 0) return null;
  const parts = path.slice(at + MARK.length).split("/");
  const name = parts[0].startsWith("@") ? `${parts[0]}/${parts[1]}` : parts[0];
  const root = path.slice(0, at + MARK.length) + name;
  const inner = [];
  let dir = dirname(path);
  while (dir.length > root.length) {
    inner.push(dir);
    dir = dirname(dir);
  }
  return { name, root, inner };
}

/** The nearest package.json above a directory, stopping at node_modules. */
export function packageRootOf(dir) {
  let at = dir;
  while (at.includes(`${sep}node_modules${sep}`)) {
    const file = join(at, "package.json");
    if (existsSync(file) && JSON.parse(readFileSync(file, "utf8")).name) {
      return at;
    }
    at = dirname(at);
  }
  return null;
}

function authorName(author) {
  if (!author) return "";
  if (typeof author === "string") return author;
  return [author.name, author.email && `<${author.email}>`]
    .filter(Boolean)
    .join(" ");
}

function licenceOf(manifest) {
  if (typeof manifest.license === "string") return manifest.license;
  if (manifest.license?.type) return manifest.license.type;
  const list = manifest.licenses?.map((l) => l.type ?? l).filter(Boolean);
  return list?.length ? list.join(" OR ") : undefined;
}

/**
 * Entries for a set of module paths and package directories. Own workspace code
 * is not under node_modules and is left out.
 */
export function jsEntries({ modules = [], packageDirs = [] }, problems) {
  const found = new Map();
  const add = (root, inner) => {
    const real = realpathSync(root);
    const known = found.get(real) ?? { root: real, inner: new Set() };
    for (const dir of inner) known.inner.add(relative(root, dir));
    found.set(real, known);
  };
  for (const path of modules) {
    const pkg = packageOfModule(path);
    if (pkg && existsSync(pkg.root)) add(pkg.root, pkg.inner);
  }
  for (const dir of packageDirs) add(dir, []);

  const packages = [...found.values()].map(({ root, inner }) => ({
    root,
    inner,
    manifest: JSON.parse(readFileSync(join(root, "package.json"), "utf8")),
  }));
  const rootsByName = new Map(packages.map((p) => [p.manifest.name, p.root]));
  const vendored = JSON.parse(
    readFileSync(join(here, "data", "native.json"), "utf8"),
  ).vendoredJs;

  const entries = [];
  for (const { root, inner, manifest } of packages) {
    // Workspace packages reached through a node_modules link are our own.
    if (manifest.name?.startsWith("@zarkey/")) continue;
    let files = licenceFiles(root);
    for (const dir of inner) files.push(...licenceFiles(join(root, dir)));
    const textOf = overrideFor(manifest.name)?.textOf;
    if (!files.length && textOf) {
      const other = rootsByName.get(textOf);
      if (!other) {
        problems.push(
          `${manifest.name}: its override takes the text of "${textOf}", which is not bundled`,
        );
      } else {
        files = licenceFiles(other);
      }
    }
    const people = [manifest.author, ...(manifest.contributors ?? [])];
    const entry = makeEntry(
      {
        name: manifest.name,
        version: manifest.version,
        licence: licenceOf(manifest),
        files,
        checkOnly: ["", ...inner].flatMap((d) => filesToCheck(join(root, d))),
        dir: root,
        authors: people.map(authorName),
      },
      problems,
    );
    if (entry) entries.push(entry);

    for (const part of vendored[manifest.name] ?? []) {
      const used = [...inner].some(
        (dir) => dir === part.dir || dir.startsWith(`${part.dir}/`),
      );
      if (!used) continue;
      entries.push({
        name: part.name,
        licence: part.licence,
        texts: [readText(join(here, "data", "texts", part.text))],
      });
    }
  }
  return entries;
}
