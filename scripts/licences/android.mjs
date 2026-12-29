// Android libraries: the artifacts Gradle resolved for the release build.
// Input is the file written by android-classpath.init.gradle:
//   { components: [{ group, name, version, files: [path], poms: [path] }],
//     projects: [directory] }
// The first pom of a component is its own, the rest are its parents.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { classifyLicence, isGoogleTermsText } from "./classify.mjs";
import {
  byName,
  cleanText,
  fallbackTexts,
  here,
  licenceIds,
  overrideFor,
  overrides,
  readText,
} from "./lib.mjs";
import { zipEntries } from "./zip.mjs";

function xmlText(text) {
  return text
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&quot;", '"')
    .replaceAll("&amp;", "&")
    .trim();
}

const blocks = (xml, tag) =>
  [...xml.matchAll(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`, "g"))].map(
    (m) => m[1],
  );
const first = (xml, tag) => {
  const found = blocks(xml, tag)[0];
  return found === undefined ? undefined : xmlText(found);
};

export function parsePom(xml) {
  const plain = xml.replace(/<!--[\s\S]*?-->/g, "");
  const licences = blocks(first(plain, "licenses") ?? "", "license");
  const licenceBlock = blocks(plain, "licenses")[0] ?? "";
  const organisation = blocks(plain, "organization")[0];
  const developers = blocks(blocks(plain, "developers")[0] ?? "", "developer");
  // Other parts of a pom have names of their own.
  const own = plain.replace(
    /<(parent|licenses|organization|developers|contributors|scm|dependencies|dependencyManagement|build|profiles|issueManagement|ciManagement|mailingLists|repositories|pluginRepositories|distributionManagement|reporting)>[\s\S]*?<\/\1>/g,
    "",
  );
  const name = first(own, "name");
  return {
    // "runtime" or "${project.artifactId}" is no title.
    name:
      name &&
      name.length <= 60 &&
      !/[:$]/.test(name) &&
      (/^[A-Z]/.test(name) || name.includes(" "))
        ? name
        : undefined,
    licences: (licences.length
      ? licences
      : blocks(licenceBlock, "license")
    ).map((l) => ({
      name: first(l, "name") ?? "",
      url: first(l, "url") ?? "",
    })),
    authors: organisation
      ? [first(organisation, "name")]
      : developers.map(
          (d) => first(d, "name") ?? first(d, "organization") ?? "",
        ),
  };
}

const GOOGLE_TERMS =
  /software development kit|terms of service|developer\.android\.com\/studio\/terms|developers\.google\.com\/ml-kit\/terms|play\.google\.com\/.*terms|play core/i;

export function isGoogleTerms({ name, url }) {
  return GOOGLE_TERMS.test(`${name} ${url}`);
}

/** A pom's licence name or address as an SPDX id. */
export function spdxFromPom({ name, url }) {
  const text = `${name} ${url}`.toLowerCase();
  if (/apache[^a-z0-9]*(license)?[^0-9]*2(\.0)?|license-2\.0/.test(text)) {
    return "Apache-2.0";
  }
  if (/\bmit\b|opensource\.org\/licenses\/mit/.test(text)) return "MIT";
  if (/bsd[^a-z0-9]*3|new bsd|modified bsd|bsd-3/.test(text)) {
    return "BSD-3-Clause";
  }
  if (/bsd[^a-z0-9]*2|simplified bsd|bsd-2/.test(text)) return "BSD-2-Clause";
  if (/cc0/.test(text)) return "CC0-1.0";
  if (/unicode/.test(text)) return "Unicode-3.0";
  if (/mozilla public license.*2|mpl[- ]?2/.test(text)) return "MPL-2.0";
  // Anything else is kept as written, so it fails by name.
  return name || url;
}

export function googleFamily(group, name) {
  if (/mlkit|ml-kit/.test(`${group}:${name}`) || group.includes(".odml")) {
    return name.includes("barcode") || name.includes("vision")
      ? "ML Kit barcode scanning"
      : "ML Kit";
  }
  if (group === "com.android.installreferrer") return "Play Install Referrer";
  if (group === "com.google.android.play") {
    return name.startsWith("app-update") ? "Play in-app updates" : "Play Core";
  }
  if (group === "com.google.android.gms") return "Play services";
  if (group === "com.google.firebase") return "Firebase";
  return group;
}

// Text files only: a resource such as res/drawable/notice_icon.png is no notice.
const NOTICE_ENTRY =
  /^(?!res\/|assets\/)(.*\/)?(licen[cs]e|notice|copying)([-_.][\w.-]*)?(?<!\.(png|webp|xml|class|kt|java|so|json|properties))$|^third_party_licen[cs]es\.(json|txt)$/i;

/** Licence and notice files inside an artifact, and inside its classes.jar. */
export function artifactNotices(file) {
  const texts = [];
  const thirdParty = [];
  if (!/\.(aar|jar)$/.test(file)) return { texts, thirdParty };
  const visit = (buffer) => {
    const found = zipEntries(
      buffer,
      (name) =>
        name === "classes.jar" ||
        (NOTICE_ENTRY.test(name) && !name.endsWith(".class")),
    );
    const byFile = new Map(found.map((e) => [e.name, e.data]));
    // Google's artifacts list the open-source code inside them this way.
    const index = byFile.get("third_party_licenses.json");
    const all = byFile.get("third_party_licenses.txt");
    if (index && all) {
      for (const [name, at] of Object.entries(JSON.parse(index.toString()))) {
        const text = all.subarray(at.start, at.start + at.length).toString();
        thirdParty.push({ name, text: cleanText(text) });
      }
    }
    for (const { name, data } of found) {
      if (name === "classes.jar") visit(data);
      else if (!name.startsWith("third_party_")) {
        const text = cleanText(data.toString("utf8"));
        if (text) texts.push(text);
      }
    }
  };
  visit(readFileSync(file));
  return { texts, thirdParty };
}

/** A short licence name for a text that comes without one. */
export function guessLicence(text) {
  return classifyLicence(text).label;
}

/**
 * Stops the build on a copyleft or non-free text, unless overrides.json says why
 * it may ship. Returns the licence to show.
 */
function checkText(key, where, text, problems, table) {
  const found = classifyLicence(text);
  const blocked = isGoogleTermsText(text) ? "Google terms" : found.blocked;
  if (!blocked) return found.label;
  const override = table?.[key];
  if (override?.found === blocked && override.licence && override.source) {
    return override.licence;
  }
  const problem = `${where}: holds a ${blocked} text. Check it, then add "${key}" under "thirdParty" in scripts/licences/overrides.json with "found": "${blocked}", "licence" and "source".`;
  if (!problems.includes(problem)) problems.push(problem);
  return found.label;
}

function nativeData() {
  return JSON.parse(readFileSync(join(here, "data", "native.json"), "utf8"));
}

const dataText = (file) => readText(join(here, "data", "texts", file));

/** Code compiled into prebuilt artifacts, which their poms do not name. */
export function embeddedEntries(ids, native = nativeData()) {
  const entries = [];
  for (const part of native.embedded) {
    const pattern = new RegExp(part.artifact);
    if (!ids.some((id) => pattern.test(id))) continue;
    entries.push({
      name: part.name,
      ...(part.version && { version: part.version }),
      licence: part.licence,
      texts: part.texts.map(dataText),
    });
  }
  return entries;
}

/**
 * Entries and Google rows for the resolved components. Artifacts that come from
 * a package under node_modules are returned as package directories instead.
 */
export function androidEntries(
  { components, projects = [] },
  problems,
  table = overrides().thirdParty,
) {
  const entries = [];
  const google = new Map();
  const packageDirs = [...projects];
  const ids = [];
  // Google's terms found inside an artifact that is not itself under them.
  const strayTerms = [];

  for (const component of components) {
    const { group, name, version, files = [], poms = [] } = component;
    const id = `${group}:${name}`;
    // Local Maven repositories inside npm packages (prebuilt Expo modules).
    const local = files.find((f) => f.includes("/node_modules/"));
    if (local) {
      packageDirs.push(local);
      continue;
    }
    ids.push(id);
    const parsed = poms.map((p) => parsePom(readFileSync(p, "utf8")));
    const licences = parsed.find((p) => p.licences.length)?.licences ?? [];
    const override = overrideFor(id, overrides().android) ?? {};
    const inside = { texts: [], thirdParty: [] };
    for (const file of files) {
      const found = artifactNotices(file);
      inside.texts.push(...found.texts);
      inside.thirdParty.push(...found.thirdParty);
    }
    const terms = override.google
      ? { url: override.google }
      : licences.find(isGoogleTerms);
    // The open-source code an artifact lists is shown whoever ships it.
    for (const part of inside.thirdParty) {
      if (isGoogleTermsText(part.text)) {
        if (!terms) strayTerms.push(part.name);
        continue;
      }
      const licence = checkText(
        part.name,
        `${id} ${version}, third-party "${part.name}"`,
        part.text,
        problems,
        table,
      );
      entries.push({
        name: part.name,
        licence,
        texts: [part.text],
        from: name,
      });
    }
    if (terms) {
      const family = googleFamily(group, name);
      const url = terms.url || "https://developer.android.com/studio/terms";
      const key = `${family}\n${url.replace(/^http:/, "https:")}`;
      if (!google.has(key)) {
        google.set(key, { name: family, url, packages: [] });
      }
      google.get(key).packages.push(`${id} ${version}`);
      continue;
    }

    const expression =
      override.licence ?? [...new Set(licences.map(spdxFromPom))].join(" OR ");
    if (!licenceIds(expression)) {
      problems.push(
        `${id} ${version}: unknown or missing licence "${expression}". Check it, then add it under "android" in scripts/licences/overrides.json with its source.`,
      );
      continue;
    }
    for (const text of inside.texts) {
      checkText(id, `${id} ${version}`, text, problems, table);
    }
    // Some publishers need their own copyright line, not a pom's author list.
    const own = overrideFor(group, nativeData().groupTexts);
    let texts = own ? own.map(dataText) : inside.texts;
    const hasLicence = texts.some((t) => guessLicence(t) !== "See text");
    if (!hasLicence) {
      const authors = parsed.find((p) => p.authors.length)?.authors;
      texts = [
        ...texts,
        ...fallbackTexts(expression, {
          name: id,
          authors,
          copyright: override.copyright,
        }),
      ];
    }
    const title = parsed[0]?.name;
    entries.push({ name: id, version, licence: expression, texts, title });
  }

  entries.push(...embeddedEntries(ids));
  for (const name of new Set(strayTerms)) {
    const url = /play core/i.test(name)
      ? "https://developer.android.com/guide/playcore/license"
      : "https://developer.android.com/studio/terms.html";
    // A listed Google library under the same terms already covers them.
    if (![...google.values()].some((row) => row.url === url)) {
      google.set(name, { name, url, packages: [name] });
    }
  }
  // Play Core and in-app updates under one terms page are one row.
  for (const [key, row] of google) {
    const updates = google.get(
      key.replace(/^Play Core\n/, "Play in-app updates\n"),
    );
    if (row.name === "Play Core" && updates) {
      updates.packages.push(...row.packages);
      google.delete(key);
    }
  }

  // One family with several terms addresses keeps them apart by name.
  const rows = [...google.values()];
  for (const row of rows) row.packages.sort();
  for (const row of rows) {
    if (rows.filter((r) => r.name === row.name).length > 1) {
      row.label = `${row.name} (${row.packages[0].split(" ")[0].split(":")[1]})`;
    }
  }
  return {
    entries,
    google: rows
      .map(({ label, ...row }) => ({ ...row, name: label ?? row.name }))
      .sort(byName),
    packageDirs,
  };
}

/**
 * React Native compiles native libraries into react-android. A new one in its
 * version file must get a licence here before the build goes on.
 */
export function checkReactNativeDependencies(toml, problems) {
  const block = toml.split("# Native Dependencies")[1]?.split(/\n\[/)[0];
  if (!block) {
    problems.push("react-native: its native dependency list was not found");
    return;
  }
  const known = new Set(nativeData().reactNativeDependencies);
  for (const match of block.matchAll(/^\s*([A-Za-z]\w*)\s*=/gm)) {
    if (!known.has(match[1])) {
      problems.push(
        `react-native: new native dependency "${match[1]}". Add it to scripts/licences/data/native.json.`,
      );
    }
  }
}
