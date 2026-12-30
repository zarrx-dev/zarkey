// Says which licence a text is when nothing else does: the third-party notices
// and licence files inside Android artifacts.

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/** Trimmed lines without comment marks or blank lines, so titles can be found. */
function tidy(text) {
  return text
    .split("\n")
    .map((line) =>
      line
        .replace(/^\s*(\/\*+|\*\/|\*|\/\/|#+)?/, "")
        .replace(/\s+/g, " ")
        .trim(),
    )
    .filter(Boolean)
    .join("\n");
}

/** A phrase that may be broken over several lines. */
const phrase = (source) =>
  new RegExp(source.replaceAll(" ", "[\\s\"'()]+"), "gi");
/** A title: a line that starts this way. */
const title = (source) => new RegExp(`^(?:the )?${source}`, "gim");

// Each mark is text a licence itself holds, not a mere mention of its name.
const MARKS = [
  ["Apache-2.0", title("apache (?:software )?license,?(?: version 2\\.0.*)?$")],
  ["Apache-2.0", title("apache license\\nversion 2\\.0")],
  ["Apache-2.0", phrase("licensed under the apache license, version 2\\.0")],
  ["Apache-2.0", phrase("apache\\.org/licenses/LICENSE-2\\.0")],
  [
    "ISC",
    phrase("for any purpose with or without fee is hereby granted, provided"),
  ],
  ["0BSD", phrase("for any purpose with or without fee is hereby granted\\.")],
  ["BSL-1.0", title("boost software license")],
  ["Unicode-3.0", title("unicode license v3")],
  ["Unicode", title("unicode,? (?:inc\\.? )?license agreement")],
  ["CC0-1.0", title("(?:creative commons legal code\\n)?cc0 1\\.0 universal")],
  ["CC-BY-4.0", title("(?:creative commons )?attribution 4\\.0 international")],
  [
    "Unlicense",
    phrase("free and unencumbered software released into the public domain"),
  ],
  ["OFL-1.1", title("sil open font license")],
  ["MPL-2.0", title("mozilla public license,?\\s(?:version )?2\\.0")],
  ["MPL-2.0", phrase("terms of the mozilla public license, v\\. 2\\.0")],
  ["MPL-1.1", title("mozilla public license,?\\s(?:version )?1\\.[01]")],
  ["GPL-2.0", title("gnu general public license,?\\sversion 2")],
  ["GPL-3.0", title("gnu general public license,?\\sversion 3")],
  ["GPL", phrase("under the terms of the GNU General Public License")],
  ["LGPL", title("gnu (?:lesser|library) general public license,?\\sversion")],
  [
    "LGPL",
    phrase("under the terms of the GNU (?:Lesser|Library) General Public"),
  ],
  ["AGPL-3.0", title("gnu affero general public license,?\\sversion")],
  ["AGPL-3.0", phrase("under the terms of the GNU Affero General Public")],
  ["EPL", title("eclipse public license\\b.{0,10}[12]\\.0")],
  ["CDDL", title("common development and distribution license")],
  ["SSPL", title("server side public license")],
  ["APSL", title("apple public source license")],
  [
    "non-commercial",
    title("(?:creative commons )?attribution.{0,3}non-?commercial"),
  ],
  [
    "non-commercial",
    phrase(
      "(?:for non-?commercial (?:use|purposes) only|only for non-?commercial (?:use|purposes)|not (?:be used )?for commercial (?:use|purposes))",
    ),
  ],
];

/** Licences that are told apart by more than one sentence. */
function compound(text) {
  const found = [];
  for (const m of text.matchAll(
    phrase(
      "permission is hereby granted, free of charge, to any person obtaining a copy of this software",
    ),
  )) {
    // Without the notice condition it is MIT-0 or a variant: not certain.
    if (phrase("this permission notice shall be included").test(text)) {
      found.push(["MIT", m.index]);
    }
  }
  for (const m of text.matchAll(
    phrase(
      "redistribution and use (?:of this software )?in source and binary forms",
    ),
  )) {
    const body = text.slice(m.index, m.index + 2500);
    if (phrase("all advertising materials").test(body)) {
      found.push(["BSD-4-Clause", m.index]);
    } else if (phrase("endorse or promote").test(body)) {
      found.push(["BSD-3-Clause", m.index]);
    } else if (
      phrase("redistributions of source code").test(body) &&
      phrase("redistributions in binary form").test(body)
    ) {
      found.push(["BSD-2-Clause", m.index]);
    }
  }
  const zlib = phrase(
    "this software is provided .?as-is.?, without any express or implied",
  ).exec(text);
  const marked = phrase("altered source versions must be plainly marked");
  if (zlib && marked.test(text)) {
    found.push(["Zlib", zlib.index]);
  }
  return found;
}

const EXCEPTIONS = [
  [phrase("gcc runtime library exception"), "GCC exception"],
  [phrase("classpath.{0,3} exception"), "Classpath exception"],
  [phrase("linking exception"), "linking exception"],
];

// Not for an AGPL-3.0 program without a person looking first.
const BLOCKED = /^(A?GPL|LGPL|EPL|CDDL|SSPL|APSL|MPL-1|BSD-4|non-commercial)/;
// A licence that starts this early is the text's own, not one quoted far down.
const OPENING = 2000;

/**
 * `label` is what a row shows; "See text" when nothing is certain. `blocked`
 * names a licence that must not ship unseen, `alsoBlocked` any further ones.
 */
export function classifyLicence(raw) {
  const text = tidy(raw);
  const found = compound(text);
  for (const [id, pattern] of MARKS) {
    for (const m of text.matchAll(pattern)) found.push([id, m.index]);
  }
  // A short dedication with no licence around it.
  if (
    !found.length &&
    text.length < 600 &&
    !/\b(except|licen[cs]ed? under)\b/i.test(text) &&
    phrase("(?:in|into|to) the public domain|^public domain").test(text)
  ) {
    found.push(["Public domain", 0]);
  }
  found.sort((a, b) => a[1] - b[1]);
  let ids = [...new Set(found.map(([id]) => id))];
  // "GPL" from a header sentence adds nothing to a versioned title.
  if (ids.some((id) => id.startsWith("GPL-"))) {
    ids = ids.filter((id) => id !== "GPL");
  }
  const exception = EXCEPTIONS.find(([p]) => text.search(p) >= 0)?.[1];
  const shown = (id) =>
    exception && /^GPL/.test(id) ? `${id} with ${exception}` : id;

  let label = "See text";
  if (ids.length === 1) label = shown(ids[0]);
  else if (ids.length > 1) label = "Several licences";

  let blocked = found
    .filter(
      ([id, at]) =>
        at < OPENING && BLOCKED.test(id) && !(exception && /^GPL/.test(id)),
    )
    .map(([id]) => id);
  if (blocked.some((id) => id.startsWith("GPL-"))) {
    blocked = blocked.filter((id) => id !== "GPL");
  }
  const [main, ...others] = new Set(blocked);
  return {
    label,
    blocked: main,
    ...(others.length && { alsoBlocked: others }),
  };
}

/** Google's own SDK terms, which some artifacts file among third-party notices. */
export function isGoogleTermsText(text) {
  const head = tidy(text).slice(0, 200);
  return /^(android software development kit\b|.{0,60}software development kit terms of service)/i.test(
    head,
  );
}

const squash = (text) =>
  text
    .toLowerCase()
    .replace(/\s+/g, "")
    .replaceAll("https:", "http:")
    .replaceAll("{", "[")
    .replaceAll("}", "]");

let apache;
function apacheForms() {
  if (!apache) {
    const path = join(
      dirname(fileURLToPath(import.meta.url)),
      "standard",
      "Apache-2.0.txt",
    );
    const text = readFileSync(path, "utf8").trimEnd();
    const full = squash(text);
    const end = squash("END OF TERMS AND CONDITIONS");
    const terms = full.slice(0, full.indexOf(end) + end.length);
    apache = { text, forms: new Set([full, terms]) };
  }
  return apache;
}

export function isStandard(text) {
  return apacheForms().forms.has(squash(text));
}

/**
 * The standard text, when a copy says exactly that and nothing of its own: no
 * copyright line, note or extra part. Only spacing, http or https and the
 * unfilled appendix may differ. Otherwise the text is returned as it is.
 */
export function asStandard(text) {
  return isStandard(text) ? apacheForms().text : text;
}
