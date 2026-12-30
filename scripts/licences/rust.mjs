// The Rust code in the app: crates, the C libraries they bundle, and the
// standard library.

import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import {
  checkText,
  cleanText,
  filesToCheck,
  fillTemplate,
  licenceFiles,
  makeEntry,
  readText,
  repoRoot,
  standardText,
} from "./lib.mjs";

const TARGET = "aarch64-linux-android";

/** `links` names that are accounted for. A new one stops the build. */
const KNOWN_LINKS = new Set(["git2", "openssl", "ssh2", "z"]);

function run(command, args) {
  return execFileSync(command, args, {
    cwd: repoRoot,
    encoding: "utf8",
    maxBuffer: 256 * 1024 * 1024,
  });
}

/** "name vX.Y.Z ..." lines of `cargo tree` as "name X.Y.Z". */
export function parseTree(output) {
  const ids = new Set();
  for (const line of output.split("\n")) {
    const match = /^(\S+) v(\S+)/.exec(line.trim());
    if (match) ids.add(`${match[1]} ${match[2]}`);
  }
  return ids;
}

/** The first comment of a C file, without its comment marks. */
export function headerComment(source) {
  const comments = source.match(/\/\*[\s\S]*?\*\//g) ?? [];
  const found = comments.find((c) => /copyright|public domain/i.test(c));
  if (!found) return "";
  return cleanText(
    found
      .slice(2, -2)
      .split("\n")
      .map((line) => line.replace(/^\s*\* ?/, ""))
      .join("\n"),
  );
}

/** C code compiled from inside the -sys crates, with its own licence files. */
function nativeEntries(packages) {
  const dirOf = (name) => {
    const found = packages.find((p) => p.name === name);
    return found && dirname(found.manifest_path);
  };
  const entries = [];

  const git = dirOf("libgit2-sys");
  if (git) {
    const source = join(git, "libgit2");
    entries.push({
      name: "libgit2",
      licence: "GPL-2.0 with linking exception",
      texts: [
        "COPYING",
        "AUTHORS",
        "deps/llhttp/LICENSE-MIT",
        "deps/pcre2/LICENCE.md",
      ].map((file) => readText(join(source, file))),
    });
  }

  const ssh = dirOf("libssh2-sys");
  if (ssh) {
    const source = join(ssh, "libssh2");
    // These files carry their own notices, which COPYING does not repeat.
    const headers = [
      "bcrypt_pbkdf.c",
      "blowfish.c",
      "chacha.c",
      "cipher-chachapoly.c",
      "poly1305.c",
    ].map(
      (file) =>
        `${file}\n\n${headerComment(readFileSync(join(source, "src", file), "utf8"))}`,
    );
    entries.push({
      name: "libssh2",
      licence: "BSD-3-Clause",
      texts: [
        readText(join(source, "COPYING")),
        ...headers,
        readText(join(source, "LICENSES", "SAX-PD-2.0.txt")),
      ],
    });
  }

  // openssl-src is a build dependency: its source becomes the linked library.
  const openssl = dirOf("openssl-src");
  if (openssl && packages.some((p) => p.name === "openssl-sys")) {
    entries.push({
      name: "OpenSSL",
      licence: "Apache-2.0",
      texts: [readText(join(openssl, "openssl", "LICENSE.txt"))],
    });
  }
  return entries;
}

/**
 * The entry of one crate from `cargo metadata`. Its inner licence files, those
 * of code it vendors, are checked too.
 */
export function crateEntry(pkg, problems, approvals) {
  const dir = dirname(pkg.manifest_path);
  const named = pkg.license_file ? [join(dir, pkg.license_file)] : [];
  const files = licenceFiles(dir);
  // Shown files are judged as they ship, so they are not checked twice.
  const checkOnly = [...filesToCheck(dir, true), ...named.filter(existsSync)];
  return makeEntry(
    {
      name: pkg.name,
      version: pkg.version,
      licence: pkg.license,
      files,
      checkOnly: checkOnly.filter((path) => !files.includes(path)),
      dir,
      authors: pkg.authors,
    },
    problems,
    undefined,
    approvals,
  );
}

function crateEntries(problems) {
  const metadata = JSON.parse(
    run("cargo", [
      "metadata",
      "--format-version",
      "1",
      "--locked",
      "--filter-platform",
      TARGET,
    ]),
  );
  // `cargo tree` applies features and target exactly, and can drop proc
  // macros: they run at compile time and none of their code is linked.
  const wanted = parseTree(
    run("cargo", [
      "tree",
      "--locked",
      "--package",
      "zarkey-ffi",
      "--target",
      TARGET,
      "--edges",
      "normal,no-proc-macro",
      "--prefix",
      "none",
      "--format",
      "{p}",
    ]),
  );
  const linked = metadata.packages.filter((p) =>
    wanted.has(`${p.name} ${p.version}`),
  );

  const entries = [];
  for (const pkg of linked) {
    if (pkg.links && !KNOWN_LINKS.has(pkg.links)) {
      problems.push(
        `${pkg.name} ${pkg.version}: links the native library "${pkg.links}". Add its licence to scripts/licences/rust.mjs.`,
      );
    }
    // No source means a crate of this repository.
    if (!pkg.source) continue;
    const entry = crateEntry(pkg, problems);
    if (entry) entries.push(entry);
  }

  const openssl = metadata.packages.filter((p) => p.name === "openssl-src");
  return { entries, native: nativeEntries([...linked, ...openssl]) };
}

const ENTITIES = { amp: "&", gt: ">", lt: "<", quot: '"', apos: "'" };

function decodeHtml(text) {
  return text.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (all, code) => {
    if (code[0] !== "#") return ENTITIES[code] ?? all;
    const hex = code[1] === "x" || code[1] === "X";
    return String.fromCodePoint(
      Number.parseInt(code.slice(hex ? 2 : 1), hex ? 16 : 10),
    );
  });
}

/**
 * The packages of the toolchain's COPYRIGHT-library.html that are among the
 * libraries built for the target.
 */
export function stdDependencies(html, libraries) {
  const found = [];
  for (const block of html.split("<h3>📦 ").slice(1)) {
    const id = block.slice(0, block.indexOf("<"));
    const match = /^(.*)-(\d+\.\d+\.\d+.*)$/.exec(id);
    if (!match || !libraries.has(match[1].replaceAll("-", "_"))) continue;
    const licence = /<b>License:<\/b>\s*([^<]*)</.exec(block)?.[1].trim();
    const texts = [...block.matchAll(/<pre>([\s\S]*?)<\/pre>/g)].map((m) =>
      cleanText(decodeHtml(m[1])),
    );
    found.push({ name: match[1], version: match[2], licence, texts });
  }
  return found;
}

/** Libraries in the sysroot that are only for tests, tools or profiling. */
const NOT_LINKED = new Set([
  "getopts",
  "proc_macro",
  "profiler_builtins",
  "test",
]);

function standardLibraryEntries(problems) {
  const doc = join(
    run("rustc", ["--print", "sysroot"]).trim(),
    "share",
    "doc",
    "rust",
    "COPYRIGHT-library.html",
  );
  const libdir = run("rustc", [
    "--print",
    "target-libdir",
    "--target",
    TARGET,
  ]).trim();
  if (!existsSync(doc) || !existsSync(libdir)) {
    problems.push(
      `Rust standard library: ${existsSync(doc) ? libdir : doc} is missing`,
    );
    return [];
  }
  const libraries = new Set(
    readdirSync(libdir)
      .map((file) => /^lib(.+)-[0-9a-f]+\.rlib$/.exec(file)?.[1])
      .filter((name) => name && !NOT_LINKED.has(name)),
  );
  const holder = "Copyright (c) The Rust Project Developers";
  const std = {
    name: "Rust standard library",
    licence: "MIT OR Apache-2.0",
    texts: [
      fillTemplate(standardText("MIT"), holder),
      standardText("Apache-2.0"),
      // Parts of it: compiler-builtins (LLVM) and the Unicode tables.
      `Copyright (c) 2003-2019 University of Illinois at Urbana-Champaign\n\n${standardText("LLVM-exception")}`,
      `Copyright (c) 1991-2024 Unicode, Inc.\n\n${standardText("Unicode-3.0")}`,
    ],
  };
  const deps = stdDependencies(readFileSync(doc, "utf8"), libraries);
  if (!deps.length) {
    problems.push(`Rust standard library: no dependencies found in ${doc}`);
  }
  const entries = deps.map((dep) => {
    const label = `${dep.name} ${dep.version}, COPYRIGHT-library.html`;
    for (const text of dep.texts) checkText(dep.name, label, text, problems);
    return dep.texts.length
      ? makeEntry(
          { name: dep.name, version: dep.version, licence: dep.licence },
          problems,
        ) && { ...dep }
      : makeEntry(dep, problems);
  });
  return [std, ...entries.filter(Boolean)];
}

export function rustEntries(problems) {
  const { entries, native } = crateEntries(problems);
  return [...entries, ...native, ...standardLibraryEntries(problems)];
}
