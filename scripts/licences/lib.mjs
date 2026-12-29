// Shared parts of the third-party licence generators. Plain Node, no packages.

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import {
  asStandard,
  classifyLicence,
  isGoogleTermsText,
  isStandard,
} from "./classify.mjs";

export const here = dirname(fileURLToPath(import.meta.url));
export const repoRoot = join(here, "..", "..");

/**
 * Licences that may ship with an AGPL-3.0-only program. Anything else stops the
 * build, so that a person looks at it first.
 */
export const KNOWN = new Set([
  "0BSD",
  "Apache-2.0",
  "BlueOak-1.0.0",
  "BSD-2-Clause",
  "BSD-3-Clause",
  "BSL-1.0",
  "bzip2-1.0.6",
  "CC0-1.0",
  "CC-BY-3.0",
  "CC-BY-3.0-US",
  "CC-BY-4.0",
  "ISC",
  "MIT",
  "MIT-0",
  "MPL-2.0",
  "OFL-1.1",
  "Unicode-3.0",
  "Unlicense",
  "Zlib",
]);
const KNOWN_EXCEPTIONS = new Set(["LLVM-exception"]);

/** Splits an SPDX expression, accepting the old "A/B" form for "A OR B". */
function tokens(expression) {
  return expression
    .replaceAll("/", " OR ")
    .replaceAll("(", " ( ")
    .replaceAll(")", " ) ")
    .trim()
    .split(/\s+/);
}

/** The licence ids in an expression, or null when any part is not known. */
export function licenceIds(expression) {
  if (typeof expression !== "string" || !expression.trim()) return null;
  const ids = [];
  const parts = tokens(expression);
  for (let i = 0; i < parts.length; i += 1) {
    const part = parts[i];
    if (["OR", "AND", "(", ")"].includes(part)) continue;
    if (part === "WITH") {
      i += 1;
      if (!KNOWN_EXCEPTIONS.has(parts[i])) return null;
      ids.push(parts[i]);
      continue;
    }
    if (!KNOWN.has(part)) return null;
    ids.push(part);
  }
  return ids.length ? ids : null;
}

/** "MIT OR Apache-2.0" as shown in a row. */
export function displayLicence(expression) {
  return tokens(expression)
    .join(" ")
    .replaceAll("( ", "(")
    .replaceAll(" )", ")")
    .replaceAll(" OR ", " or ")
    .replaceAll(" AND ", " and ")
    .replaceAll(" WITH ", " with ");
}

const LICENCE_FILE = /^(licen[cs]es?|copying|notice|unlicen[cs]e|copyright)/i;
const CODE_FILE = /\.(c|cjs|h|js|json|map|mjs|py|rs|ts)$/i;

export function cleanText(text) {
  return text
    .replace(/^\uFEFF/, "")
    .replaceAll("\r\n", "\n")
    .replace(/[ \t]+$/gm, "")
    .replace(/^\n+/, "")
    .trimEnd();
}

/** Every licence and notice file directly inside a directory. */
export function licenceFiles(dir) {
  return readdirSync(dir)
    .filter((name) => LICENCE_FILE.test(name) && !CODE_FILE.test(name))
    .sort()
    .map((name) => join(dir, name))
    .filter((path) => statSync(path).isFile());
}

/**
 * Licence files that are checked without being shown: what is in folders such as
 * LICENSES/, and with `deep`, the licence files of every folder.
 */
export function filesToCheck(dir, deep = false, inFolder = false) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    const named = LICENCE_FILE.test(entry.name);
    if (entry.isDirectory()) {
      if (entry.name === "node_modules" || !(deep || inFolder || named)) {
        return [];
      }
      return filesToCheck(path, deep, inFolder || named);
    }
    const wanted = entry.isFile() && (inFolder || (deep && named));
    return wanted && !CODE_FILE.test(entry.name) ? [path] : [];
  });
}

export function readText(path) {
  return cleanText(readFileSync(path, "utf8"));
}

export function standardText(id) {
  const path = join(here, "standard", `${id}.txt`);
  if (!existsSync(path)) throw new Error(`no standard text for ${id}`);
  return readText(path);
}

const PLACEHOLDER = /^\s*Copyright (\(c\) )?[<[].*$/im;

/** Puts the holder into the "Copyright (c) <year> <holders>" line of a template. */
export function fillTemplate(text, copyright) {
  if (PLACEHOLDER.test(text)) return text.replace(PLACEHOLDER, () => copyright);
  return `${copyright}\n\n${text}`;
}

/**
 * Texts for something that ships no licence file: the standard text of every id
 * in the expression, with the copyright or authors line from its manifest.
 * Without one, only a template that has a copyright line gets the name.
 */
export function fallbackTexts(expression, { name, authors, copyright }) {
  const holders = (authors ?? []).filter(Boolean).join(", ");
  const line = copyright ?? (holders ? `Copyright (c) ${holders}` : undefined);
  return licenceIds(expression).map((id) => {
    const text = standardText(id);
    if (line) return fillTemplate(text, line);
    // Apache's placeholder is in its how-to appendix, not a line of its own.
    return PLACEHOLDER.test(text) && id !== "Apache-2.0"
      ? fillTemplate(text, `Copyright (c) the ${name} authors`)
      : text;
  });
}

let overrideFile;
export function overrides() {
  overrideFile ??= JSON.parse(
    readFileSync(join(here, "overrides.json"), "utf8"),
  );
  return overrideFile;
}

/** The hand-kept override for a name, also matching "@scope/*". */
export function overrideFor(name, table = overrides().packages) {
  if (table[name]) return table[name];
  const slash = name.indexOf("/");
  if (name.startsWith("@") && slash > 0) {
    return table[`${name.slice(0, slash)}/*`];
  }
  return undefined;
}

/**
 * Stops the run on a copyleft or non-free text, unless "thirdParty" in
 * overrides.json says why it may ship. An approval names what was found, so
 * another such licence showing up later still stops. Returns the licence to show.
 */
export function checkText(
  key,
  where,
  text,
  problems,
  approvals = overrides().thirdParty,
) {
  const found = classifyLicence(text);
  const blocked = isGoogleTermsText(text)
    ? ["Google terms"]
    : [found.blocked, ...(found.alsoBlocked ?? [])].filter(Boolean);
  if (!blocked.length) return found.label;
  const approval = approvals?.[key];
  const approved = [approval?.found].flat();
  if (
    blocked.every((id) => approved.includes(id)) &&
    approval.licence &&
    approval.source
  ) {
    return approval.licence;
  }
  const value = JSON.stringify(blocked.length > 1 ? blocked : blocked[0]);
  const problem = `${where}: holds a ${blocked.join(" and ")} text. Check it, then add "${key}" under "thirdParty" in scripts/licences/overrides.json with "found": ${value}, "licence" and "source".`;
  if (!problems.includes(problem)) problems.push(problem);
  return found.label;
}

/**
 * One dependency with its licence and texts. Problems are collected rather than
 * thrown, so one run names them all. `files` are shown and checked, `checkOnly`
 * only checked; `dir` is the package, to name files by.
 */
export function makeEntry(
  { name, version, licence, files = [], checkOnly = [], dir, authors },
  problems,
  table,
  approvals,
) {
  const override = overrideFor(name, table) ?? {};
  const expression = override.licence ?? licence;
  const label = version ? `${name} ${version}` : name;
  if (!licenceIds(expression)) {
    problems.push(
      `${label}: unknown or missing licence "${expression ?? ""}". Check it, then add it to scripts/licences/overrides.json with its source.`,
    );
    return null;
  }
  const read = (file) => ({ file, text: readText(file) });
  let shown = files.map(read);
  if (override.ownPartBefore) {
    shown = shown.map(({ file, text }) => ({
      file,
      text: cleanText(text.split(override.ownPartBefore)[0]),
    }));
  }
  if (override.text) {
    shown = [read(join(here, "data", "texts", override.text))];
  }
  // A cut or replaced text is judged as it ships.
  for (const { file, text } of [...shown, ...checkOnly.map(read)]) {
    const path = relative(dir ?? dirname(file), file);
    checkText(name, `${label}, ${path}`, text, problems, approvals);
  }
  let texts = shown.map((s) => s.text).filter(Boolean);
  // A notice alone is not the licence.
  const onlyNotice =
    files.length > 0 && files.every((f) => /notice[^/]*$/i.test(f));
  if (!texts.length || (onlyNotice && !override.text)) {
    texts = [
      ...texts,
      ...fallbackTexts(expression, {
        name,
        authors,
        copyright: override.copyright,
      }),
    ];
  }
  return { name, version, licence: expression, texts };
}

export function failOnProblems(problems) {
  if (!problems.length) return;
  throw new Error(
    `Third-party licences cannot be generated:\n  ${problems.join("\n  ")}`,
  );
}

// Names that belong together, and plain names for Maven coordinates.
const FAMILIES = [
  [/^io\.github\.expo[.:]/, "Expo native libraries"],
  [/^(expo($|-)|@expo\/)/, "Expo"],
  [/^(react-native$|@react-native\/|com\.facebook\.react:)/, "React Native"],
  [/^uniffi($|_)/, "UniFFI"],
  [/^pgp$/, "rPGP"],
  [
    /^(icu_|litemap$|potential_utf$|tinystr$|writeable$|yoke$|zerofrom$|zerotrie$|zerovec$)/,
    "ICU4X",
  ],
  [/^@noble\//, "noble cryptography"],
  [/^@radix-ui\//, "Radix UI"],
  [/^@ubjs\//, "uniffi-bindgen-react-native"],
  [/^androidx\.|^AndroidX /, "AndroidX"],
  // "Kotlin" alone is the compiler's notice and keeps its own title.
  [/^org\.jetbrains|^Kotlin |^kotlinx?_/, "Kotlin and JetBrains libraries"],
  [/^com\.parse\.bolts:/, "Bolts"],
  [/^com\.facebook\.fresco:/, "Fresco"],
  [/^com\.squareup\.okhttp3:/, "OkHttp"],
  [/^com\.squareup\.okio:/, "Okio"],
  [/^com\.squareup\.zstd:/, "zstd-kmp"],
  [/^com\.facebook\.soloader:/, "SoLoader"],
  [/^com\.facebook\.hermes:/, "Hermes"],
  [/^com\.facebook\.fbjni:/, "fbjni"],
  [/^com\.facebook\.device\.yearclass:/, "Device Year Class"],
  [/^com\.facebook\.infer\.annotation:/, "Infer annotations"],
  [/^com\.facebook\.yoga:proguard/, "Yoga ProGuard annotations"],
  [/^com\.google\.firebase:|^Firebase$/, "Firebase Android SDK"],
  [/^com\.google\.android\.datatransport:/, "Google DataTransport"],
  [/^com\.google\.android\.material:/, "Material Components for Android"],
  [/^com\.google\.code\.findbugs:jsr305$|^JSR 305$/, "JSR 305"],
  [/^javax\.inject:|^JSR 330$/, "JSR 330"],
  [/^jakarta\.inject:/, "Jakarta Dependency Injection"],
  [/^J2ObjC$|^com\.google\.j2objc:/, "J2ObjC"],
  [/^Dagger$|^com\.google\.dagger:/, "Dagger"],
  [/^Error Prone$|^com\.google\.errorprone:/, "Error Prone"],
  [/^Guava($| )|^com\.google\.guava:/, "Guava"],
  [/^Google Auto$|^com\.google\.auto\./, "Google Auto"],
  [/^com\.google\.code\.gson:/, "Gson"],
  [/^FlatBuffers$|^com\.google\.flatbuffers:/, "FlatBuffers"],
  [/^JsInterop Annotations$|^com\.google\.jsinterop:/, "JsInterop Annotations"],
  [
    /^Checker Framework|^org\.checkerframework:/,
    "Checker Framework Annotations",
  ],
  [/^JSpecify$|^org\.jspecify:/, "JSpecify"],
  [/^java_annotations$/, "Java annotations"],
  [/^commons-codec:/, "Apache Commons Codec"],
  [/^commons-io:/, "Apache Commons IO"],
  [/^me\.leolin:/, "ShortcutBadger"],
  [/^org\.brotli:/, "Brotli decoder"],
  [/^io\.github\.zxing-cpp:/, "ZXing-C++"],
];

export function familyOf(name) {
  return FAMILIES.find(([pattern]) => pattern.test(name))?.[1];
}

export function byName(a, b) {
  return (
    a.name.localeCompare(b.name, "en", { sensitivity: "base" }) ||
    a.name.localeCompare(b.name, "en")
  );
}

/**
 * Stores each distinct text once. Copies that differ only in layout are one, as
 * are plain copies of a standard licence, which hold nothing to lose.
 */
export function textStore() {
  const texts = [];
  const seen = new Map();
  return {
    texts,
    add(text) {
      const kept = asStandard(text);
      const key = kept.replace(/\s+/g, " ").trim();
      if (!seen.has(key)) {
        seen.set(key, texts.length);
        texts.push(kept);
      }
      return seen.get(key);
    },
  };
}

/** Whether two names differ only in case, spacing or punctuation. */
const sameName = (a, b) =>
  a.toLowerCase().replace(/[^a-z0-9]/g, "") ===
  b.toLowerCase().replace(/[^a-z0-9]/g, "");

/** A Maven coordinate or a name out of a notice list: not a package name. */
const needsTitle = (name) => /[: ]/.test(name) || /^[A-Z]/.test(name);

/** Who holds the copyright, when a short text says so. */
function holderOf(text) {
  // A long notice quotes many holders; none of them names the row.
  if (text.length > 20000) return undefined;
  const found = /^[ \t]*copyright (?=\(c\)|©|\d)([^\n]*)/im.exec(text);
  const holder = found?.[1]
    .replace(/\(c\)|©|all rights reserved|<[^>]*>/gi, "")
    .replace(/\b(19|20)\d\d\b/g, "")
    .replace(/^[\s,.\-–]+|[\s,.\-–]+$/g, "")
    .replace(/^the /i, "");
  return holder && /^[A-Za-z][^[\]{}]{2,48}$/.test(holder) ? holder : undefined;
}

/** Words that could tell a row apart from the one that has the plain title. */
function qualifiers(group, lead, others, texts) {
  const words = [];
  const { base } = group;
  const names = [...new Set(group.members.values())];
  const rest = others.filter((g) => g !== group);
  // A module or licence that another row has too says nothing.
  if (
    names.length === 1 &&
    !rest.some((g) => [...g.members.values()].includes(names[0]))
  ) {
    const short = names[0]
      .slice(names[0].indexOf(":") + 1)
      .replace(/^AndroidX /, "")
      .replace(/ library\.?$/, "");
    if (!sameName(short, base)) words.push(short);
  }
  if (
    group.licence !== lead.licence &&
    !rest.some((g) => g.licence === group.licence)
  ) {
    words.push(group.licence);
  }
  if (group.texts.every((i) => isStandard(texts[i]))) {
    words.push("licence text only");
  }
  const holders = (g) => g.texts.map((i) => holderOf(texts[i])).filter(Boolean);
  const theirs = new Set(holders(lead));
  for (const holder of holders(group)) {
    if (!theirs.has(holder)) words.push(`${holder} notice`);
  }
  if (group.from.size > 1 && !lead.from.size) {
    words.push("as listed inside other libraries");
  }
  for (const from of [...group.from].sort()) words.push(`notice in ${from}`);
  const longer = size(group, texts) > size(lead, texts);
  words.push(longer ? "longer notice" : "shorter notice");
  return words;
}

const size = (group, texts) =>
  group.texts.reduce((sum, i) => sum + texts[i].length, 0);

/**
 * Gives every group a title of its own. The plain title goes to the group that
 * holds the main package, or else the largest, or else the shortest text.
 */
function titleGroups(groups, texts) {
  const byTitle = new Map();
  for (const group of groups) {
    const key = group.base.toLowerCase();
    byTitle.set(key, [...(byTitle.get(key) ?? []), group]);
  }
  const used = new Set();
  const rest = [];
  for (const same of byTitle.values()) {
    const [first] = same;
    if (same.length === 1) {
      first.name = first.base;
      used.add(first.name.toLowerCase());
      continue;
    }
    const names = new Set(same.flatMap((g) => [...g.members.values()]));
    // Versions of one package differ only in the version.
    if (names.size === 1 && !needsTitle([...names][0])) {
      for (const group of same) {
        group.name = [...group.members.keys()].sort()[0];
      }
      continue;
    }
    const main = (g) =>
      [...g.members.values()].some((n) =>
        sameName(n.slice(n.indexOf(":") + 1), g.base),
      );
    const [lead, ...others] = [...same].sort(
      (a, b) =>
        main(b) - main(a) ||
        b.members.size - a.members.size ||
        size(a, texts) - size(b, texts),
    );
    lead.name = lead.base;
    used.add(lead.name.toLowerCase());
    rest.push(...others.map((group) => ({ group, lead, others })));
  }
  for (const { group, lead, others } of rest) {
    const [name] = [...group.members.values()].sort();
    // An npm package or crate name says enough by itself.
    const titles = needsTitle(name)
      ? qualifiers(group, lead, others, texts).map(
          (word) => `${group.base} (${word})`,
        )
      : [name];
    group.name =
      titles.find((t) => !used.has(t.toLowerCase())) ??
      [...group.members.keys()].sort()[0];
    used.add(group.name.toLowerCase());
  }
}

/**
 * Joins entries into rows. Only entries of the same name or name family with the
 * same licence and exactly the same texts share a row, so no copyright line is
 * ever merged away.
 */
export function mergeRows(entries, store) {
  const groups = new Map();
  for (const entry of entries) {
    const base = familyOf(entry.name) ?? entry.title ?? entry.name;
    const texts = [...new Set(entry.texts.map((t) => store.add(t)))];
    const key = JSON.stringify([
      base,
      displayLicence(entry.licence),
      [...texts].sort((a, b) => a - b),
    ]);
    let group = groups.get(key);
    if (!group) {
      group = {
        base,
        licence: displayLicence(entry.licence),
        texts,
        members: new Map(),
        from: new Set(),
      };
      groups.set(key, group);
    }
    const label = entry.version ? `${entry.name} ${entry.version}` : entry.name;
    group.members.set(label, entry.name);
    if (entry.from) group.from.add(entry.from);
  }

  const all = [...groups.values()];
  titleGroups(all, store.texts);
  return all
    .map((group) => ({
      name: group.name,
      licence: group.licence,
      packages: [...group.members.keys()].sort(),
      texts: group.texts,
    }))
    .sort(byName);
}

/** The hand-kept fonts and data that a target ships. */
export function assetRows(target, store) {
  const dataDir = join(here, "data");
  const assets = JSON.parse(readFileSync(join(dataDir, "assets.json"), "utf8"));
  return assets
    .filter((asset) => asset.targets.includes(target))
    .map((asset) => ({
      name: asset.name,
      licence: asset.licence,
      packages: [asset.source],
      texts: asset.files.map((file) =>
        store.add(readText(join(dataDir, file))),
      ),
    }))
    .sort(byName);
}

/** The plain text file that ships with the extension and the relay. */
export function formatNotices(title, sections, texts) {
  const rule = "=".repeat(72);
  const out = [title, ""];
  for (const { heading, rows } of sections) {
    if (!rows.length) continue;
    out.push(rule, heading, rule, "");
    for (const row of rows) {
      out.push(rule, `${row.name} (${row.licence})`);
      out.push(row.packages.join(", "), rule, "");
      for (const index of row.texts) out.push(texts[index], "");
    }
  }
  return `${out.join("\n").trimEnd()}\n`;
}
