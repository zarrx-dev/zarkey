// The pure parts of scripts/licences, run here so CI covers them.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { crc32 } from "node:zlib";
import { afterAll, describe, expect, it } from "vitest";
import {
  androidEntries,
  checkReactNativeDependencies,
  embeddedEntries,
  googleFamily,
  isGoogleTerms,
  parsePom,
  spdxFromPom,
} from "../../../scripts/licences/android.mjs";
import {
  classifyLicence,
  isGoogleTermsText,
} from "../../../scripts/licences/classify.mjs";
import { jsEntries, packageOfModule } from "../../../scripts/licences/js.mjs";
import {
  assetRows,
  displayLicence,
  failOnProblems,
  fallbackTexts,
  formatNotices,
  licenceIds,
  makeEntry,
  mergeRows,
  standardText,
  textStore,
} from "../../../scripts/licences/lib.mjs";
import {
  crateEntry,
  headerComment,
  parseTree,
  stdDependencies,
} from "../../../scripts/licences/rust.mjs";

const temp = mkdtempSync(join(tmpdir(), "licences-test-"));
afterAll(() => rmSync(temp, { recursive: true, force: true }));

function file(path, content) {
  const full = join(temp, path);
  mkdirSync(join(full, ".."), { recursive: true });
  writeFileSync(full, content);
  return full;
}

/** A zip with stored entries, as much of the format as the reader needs. */
function zip(entries) {
  const locals = [];
  const central = [];
  let offset = 0;
  for (const [name, text] of Object.entries(entries)) {
    const data = Buffer.from(text);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt32LE(crc32(data), 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt16LE(name.length, 26);
    const head = Buffer.alloc(46);
    head.writeUInt32LE(0x02014b50, 0);
    head.writeUInt32LE(data.length, 20);
    head.writeUInt16LE(name.length, 28);
    head.writeUInt32LE(offset, 42);
    locals.push(local, Buffer.from(name), data);
    central.push(head, Buffer.from(name));
    offset += 30 + name.length + data.length;
  }
  const directory = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(entries).length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, end]);
}

const pom = (licence, url = "", more = "") => `<project>
  <licenses><license><name>${licence}</name><url>${url}</url></license></licenses>
  ${more}
</project>`;

describe("licence detection", () => {
  it("accepts SPDX expressions, including the old slash form", () => {
    expect(licenceIds("MIT/Apache-2.0")).toEqual(["MIT", "Apache-2.0"]);
    expect(licenceIds("(MIT OR Apache-2.0) AND Unicode-3.0")).toHaveLength(3);
    expect(licenceIds("Apache-2.0 WITH LLVM-exception")).toHaveLength(2);
  });

  it("refuses unknown and incompatible licences", () => {
    for (const bad of [
      undefined,
      "",
      "UNLICENSED",
      "SEE LICENSE IN LICENSE",
      "GPL-2.0-only",
      "SSPL-1.0",
      "CC-BY-NC-4.0",
      "MIT OR EPL-2.0",
    ]) {
      expect(licenceIds(bad)).toBeNull();
    }
  });

  it("names every unknown package when it fails", () => {
    const problems = [];
    makeEntry({ name: "one", version: "1.0.0" }, problems);
    makeEntry({ name: "two", licence: "EPL-2.0" }, problems);
    expect(() => failOnProblems(problems)).toThrow(/one 1\.0\.0[\s\S]*two/);
    expect(() => failOnProblems([])).not.toThrow();
  });

  it("takes a licence from an override", () => {
    const table = { "@odd/*": { licence: "MIT" } };
    const entry = makeEntry({ name: "@odd/one" }, [], table);
    expect(entry.licence).toBe("MIT");
  });

  it("writes SPDX operators in words", () => {
    expect(displayLicence("MIT OR Apache-2.0")).toBe("MIT or Apache-2.0");
    expect(displayLicence("MIT/Apache-2.0")).toBe("MIT or Apache-2.0");
  });
});

describe("licence of a text", () => {
  const bsd = (more) =>
    `Redistribution and use in source and binary forms, with or without\nmodification, are permitted if:\n* Redistributions of source code must retain it.\n* Redistributions in binary form must reproduce it.\n${more}`;
  const label = (text) => classifyLicence(text).label;

  it("names the licence the text itself is", () => {
    const cases = {
      "Mozilla Public License Version 2.0\n1. Definitions": "MPL-2.0",
      "GNU LESSER GENERAL PUBLIC LICENSE\nVersion 2.1, February 1999": "LGPL",
      "GNU GENERAL PUBLIC LICENSE\nVersion 3, 29 June 2007\n\nGCC RUNTIME LIBRARY EXCEPTION":
        "GPL-3.0 with GCC exception",
      "Eclipse Public License - v 2.0": "EPL",
      "COMMON DEVELOPMENT AND DISTRIBUTION LICENSE (CDDL) Version 1.0": "CDDL",
      [bsd("")]: "BSD-2-Clause",
      [bsd("Do not use our names to endorse or promote products.")]:
        "BSD-3-Clause",
      [standardText("ISC")]: "ISC",
      [standardText("Zlib")]: "Zlib",
      [standardText("Unicode-3.0")]: "Unicode-3.0",
      [standardText("Apache-2.0")]: "Apache-2.0",
      [standardText("MIT")]: "MIT",
      "This code is in the public domain.": "Public domain",
      "Ask the authors before use.": "See text",
      [`${standardText("Apache-2.0")}\n\n${standardText("MIT")}`]:
        "Several licences",
    };
    for (const [text, expected] of Object.entries(cases)) {
      expect(label(text)).toBe(expected);
    }
  });

  it("blocks a copyleft or non-commercial main licence", () => {
    const blocked = (text) => classifyLicence(text).blocked;
    expect(blocked("GNU GENERAL PUBLIC LICENSE\nVersion 2, June 1991")).toBe(
      "GPL-2.0",
    );
    expect(blocked("Server Side Public License\nVERSION 1")).toBe("SSPL");
    expect(blocked("Free for non-commercial use only.")).toBe("non-commercial");
    expect(blocked(standardText("Unlicense"))).toBeUndefined();
    expect(blocked(standardText("MPL-2.0"))).toBeUndefined();
    // Quoted far down a notice that is mainly something else.
    const long = `${standardText("Apache-2.0")}\nGNU GENERAL PUBLIC LICENSE\nVersion 2`;
    expect(classifyLicence(long)).toEqual({ label: "Several licences" });
  });

  it("knows Google's terms from a mention of them", () => {
    expect(isGoogleTermsText("ANDROID SOFTWARE DEVELOPMENT KIT\n\nTerms")).toBe(
      true,
    );
    expect(isGoogleTermsText(standardText("MIT"))).toBe(false);
  });
});

describe("row titles", () => {
  const entry = (name, text, more = {}) => ({
    name,
    version: "1.0",
    licence: "Apache-2.0",
    texts: [text],
    ...more,
  });
  const apache = standardText("Apache-2.0");

  it("joins plain copies of a standard licence, not ones with a holder", () => {
    const store = textStore();
    const rows = mergeRows(
      [
        entry("androidx.a:a", apache),
        entry("androidx.b:b", apache.replace("http:", "https:")),
        entry("androidx.c:c", `Copyright (c) 2010 Ada\n\n${apache}`),
      ],
      store,
    );
    expect(rows.map((r) => [r.name, r.packages.length])).toEqual([
      ["AndroidX", 2],
      ["AndroidX (c)", 1],
    ]);
    expect(store.texts).toHaveLength(2);
  });

  it("tells notices of one name apart by where they came from", () => {
    const rows = mergeRows(
      [
        { name: "Kotlin", licence: "MIT", texts: ["one"], from: "base" },
        { name: "Kotlin", licence: "MIT", texts: ["three"], from: "tasks" },
      ],
      textStore(),
    );
    expect(rows.map((r) => r.name)).toEqual([
      "Kotlin",
      "Kotlin (notice in tasks)",
    ]);
  });

  it("uses a title in place of a coordinate", () => {
    const [row] = mergeRows(
      [entry("org.x:y", "T", { title: "Why" })],
      textStore(),
    );
    expect(row).toMatchObject({ name: "Why", packages: ["org.x:y 1.0"] });
  });
});

describe("fallback text", () => {
  it("puts the authors into the copyright line", () => {
    const [text] = fallbackTexts("MIT", { name: "x", authors: ["Ada"] });
    expect(text).toContain("Copyright (c) Ada");
    expect(text).toContain("Permission is hereby granted");
    expect(text).not.toContain("<year>");
  });

  it("names the package only where the text needs a holder", () => {
    const [mit] = fallbackTexts("MIT", { name: "x" });
    expect(mit).toContain("Copyright (c) the x authors");
    const [mpl] = fallbackTexts("MPL-2.0", { name: "x" });
    expect(mpl.startsWith("Mozilla Public License")).toBe(true);
  });

  it("is added when a package ships only a notice", () => {
    const notice = file("noticed/NOTICE", "Notice of Ada");
    const entry = makeEntry(
      { name: "noticed", licence: "Apache-2.0", files: [notice] },
      [],
    );
    expect(entry.texts).toHaveLength(2);
  });
});

describe("rows", () => {
  const entry = (name, text, version = "1.0.0", licence = "MIT") => ({
    name,
    version,
    licence,
    texts: [text],
  });

  it("sorts by name without regard to case and stores a text once", () => {
    const store = textStore();
    const rows = mergeRows(
      [entry("zed", "T"), entry("Alpha", "T"), entry("beta", "T  ")],
      store,
    );
    expect(rows.map((r) => r.name)).toEqual(["Alpha", "beta", "zed"]);
    expect(store.texts).toEqual(["T"]);
  });

  it("joins a family only where the texts are the same", () => {
    const rows = mergeRows(
      [
        entry("expo", "Copyright Expo"),
        entry("expo-font", "Copyright Expo"),
        entry("expo-odd", "Copyright Someone"),
      ],
      textStore(),
    );
    expect(rows.map((r) => [r.name, r.packages.length])).toEqual([
      ["Expo", 2],
      ["expo-odd", 1],
    ]);
  });

  it("keeps unrelated packages and differing versions apart", () => {
    const rows = mergeRows(
      [
        entry("a", "T"),
        entry("b", "T"),
        entry("c", "one", "1.0.0"),
        entry("c", "two", "2.0.0"),
      ],
      textStore(),
    );
    expect(rows.map((r) => r.name)).toEqual(["a", "b", "c 1.0.0", "c 2.0.0"]);
  });

  it("gives each target its fonts and data", () => {
    const names = (target) => assetRows(target, textStore()).map((r) => r.name);
    expect(names("app")).toEqual([
      "EFF large wordlist",
      "Roboto Flex",
      "Roboto Mono",
      "Simple Icons",
    ]);
    expect(names("extension")).toEqual(["EFF large wordlist", "Roboto Flex"]);
  });

  it("prints every row and text in the notices file", () => {
    const out = formatNotices(
      "Title",
      [
        {
          heading: "Libraries",
          rows: [{ name: "a", licence: "MIT", packages: ["a 1"], texts: [0] }],
        },
        { heading: "Empty", rows: [] },
      ],
      ["the text"],
    );
    expect(out).toContain("a (MIT)");
    expect(out).toContain("the text");
    expect(out).not.toContain("Empty");
  });
});

describe("JavaScript packages", () => {
  it("finds the package of a module in a pnpm store", () => {
    const found = packageOfModule(
      "/r/node_modules/.pnpm/a@1/node_modules/@s/a/build/v/x.js",
    );
    expect(found.name).toBe("@s/a");
    expect(found.inner).toHaveLength(2);
  });

  it("reads each bundled package once", () => {
    const manifest = file(
      "js/node_modules/demo/package.json",
      JSON.stringify({ name: "demo", version: "1.0.0", license: "MIT" }),
    );
    file("js/node_modules/demo/LICENSE", "Copyright Demo");
    const one = file("js/node_modules/demo/a.js", "");
    const two = file("js/node_modules/demo/b.js", "");
    const entries = jsEntries({ modules: [one, two, manifest] }, []);
    expect(entries).toEqual([
      {
        name: "demo",
        version: "1.0.0",
        licence: "MIT",
        texts: ["Copyright Demo"],
      },
    ]);
  });
});

describe("texts of JavaScript packages and crates", () => {
  const gpl = "GNU GENERAL PUBLIC LICENSE\nVersion 3, 29 June 2007\n";
  const lgpl =
    "GNU LESSER GENERAL PUBLIC LICENSE\nVersion 2.1, February 1999\n";
  const mit = standardText("MIT");

  /** A bundled package that declares MIT, with these files. */
  const bundled = (name, files) => {
    const at = (path, content) =>
      file(`${name}/node_modules/${name}/${path}`, content);
    at(
      "package.json",
      JSON.stringify({ name, version: "1.0.0", license: "MIT" }),
    );
    for (const [path, content] of Object.entries(files)) at(path, content);
    return at("dist/vendor/a.js", "");
  };
  const problemsOf = (module) => {
    const problems = [];
    jsEntries({ modules: [module] }, problems);
    return problems;
  };

  it("stops at a GPL text under a declared MIT", () => {
    const [problem, ...more] = problemsOf(bundled("sly", { LICENSE: gpl }));
    expect(more).toEqual([]);
    expect(problem).toMatch(/sly 1\.0\.0, LICENSE: holds a GPL-3\.0 text/);
    expect(problem).toContain('"found": "GPL-3.0"');
    expect(problemsOf(bundled("plain", { LICENSE: mit }))).toEqual([]);
  });

  it("checks vendored code and licence folders", () => {
    const problems = problemsOf(
      bundled("outer", {
        LICENSE: mit,
        "dist/vendor/COPYING": gpl,
        "LICENSES/other.txt": lgpl,
      }),
    );
    expect(problems.join("\n")).toMatch(/dist\/vendor\/COPYING.*GPL-3\.0/);
    expect(problems.join("\n")).toMatch(/LICENSES\/other\.txt.*LGPL/);
  });

  it("passes an approval only for what it names", () => {
    const check = (text, found) => {
      const problems = [];
      const license = file("approved/LICENSE", text);
      const approvals = { a: { found, licence: "MIT", source: "read" } };
      makeEntry(
        { name: "a", licence: "MIT", files: [license] },
        problems,
        {},
        approvals,
      );
      return problems;
    };
    expect(check(gpl, "GPL-3.0")).toEqual([]);
    expect(check(lgpl, "GPL-3.0")[0]).toContain("LGPL");
    const both = `${lgpl}\n${gpl}`;
    expect(check(both, "LGPL")[0]).toContain('["LGPL","GPL-3.0"]');
    expect(check(both, ["LGPL", "GPL-3.0"])).toEqual([]);
  });

  it("judges a cut text on what ships", () => {
    const license = file("cut/LICENSE", `${mit}\n# Tools\n${gpl}`);
    const problems = [];
    makeEntry(
      { name: "cut", licence: "MIT", files: [license] },
      problems,
      { cut: { ownPartBefore: "# Tools" } },
      {},
    );
    expect(problems).toEqual([]);
  });

  it("checks a crate's own and vendored licence files", () => {
    const manifest = file("crate/Cargo.toml", "");
    file("crate/LICENSE-MIT", mit);
    file("crate/vendor/c/COPYING", gpl);
    const problems = [];
    crateEntry(
      { name: "c", version: "2.0.0", license: "MIT", manifest_path: manifest },
      problems,
      {},
    );
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatch(/c 2\.0\.0, vendor\/c\/COPYING.*GPL-3\.0/);
  });
});

describe("Rust", () => {
  it("reads cargo tree lines", () => {
    const ids = parseTree("a v1.0.0\nb v2.0.0 (*)\n\n");
    expect([...ids]).toEqual(["a 1.0.0", "b 2.0.0"]);
  });

  it("takes the notice at the head of a C file", () => {
    const source = "/* $Id$ */\n/*\n * Copyright (c) Ada\n */\nint x;";
    expect(headerComment(source)).toBe("Copyright (c) Ada");
  });

  it("keeps only the built libraries of the standard library notices", () => {
    const block = (id) =>
      `<h3>📦 ${id}</h3><p><b>License:</b> MIT</p><pre>&#34;${id}&#34;</pre>`;
    const found = stdDependencies(
      block("rustc-demangle-0.1.27") + block("clap-4.6.0"),
      new Set(["rustc_demangle"]),
    );
    expect(found).toEqual([
      {
        name: "rustc-demangle",
        version: "0.1.27",
        licence: "MIT",
        texts: ['"rustc-demangle-0.1.27"'],
      },
    ]);
  });
});

describe("Android", () => {
  const classes = zip({ "META-INF/NOTICE.txt": "Inner notice" });
  const aar = file("gradle/lib.aar", zip({ "classes.jar": classes }));
  const component = (group, name, poms, files = []) => ({
    group,
    name,
    version: "1.0",
    files,
    poms,
  });
  const parent = file(
    "poms/parent.pom",
    pom(
      "The Apache Software License, Version 2.0",
      "",
      "<organization><name>Org</name></organization>",
    ),
  );
  const child = file("poms/child.pom", "<project></project>");
  const terms = (name) =>
    file(
      `poms/${name}.pom`,
      pom(
        "Android Software Development Kit License",
        "https://developer.android.com/studio/terms.html",
      ),
    );

  it("reads names, addresses and authors from a pom", () => {
    const parsed = parsePom(
      pom(
        "MIT License",
        "https://opensource.org/licenses/MIT",
        "<developers><developer><name>Ada</name></developer></developers>",
      ),
    );
    expect(parsed.authors).toEqual(["Ada"]);
    expect(spdxFromPom(parsed.licences[0])).toBe("MIT");
    expect(isGoogleTerms(parsed.licences[0])).toBe(false);
  });

  it("knows Google's terms and families", () => {
    expect(isGoogleTerms({ name: "ML Kit Terms of Service", url: "" })).toBe(
      true,
    );
    expect(googleFamily("com.google.mlkit", "barcode-scanning")).toBe(
      "ML Kit barcode scanning",
    );
    expect(googleFamily("com.google.android.play", "app-update-ktx")).toBe(
      "Play in-app updates",
    );
  });

  it("takes the licence from a parent pom and the notices from the artifact", () => {
    const problems = [];
    const { entries } = androidEntries(
      { components: [component("org.x", "lib", [child, parent], [aar])] },
      problems,
    );
    expect(problems).toEqual([]);
    expect(entries[0].licence).toBe("Apache-2.0");
    expect(entries[0].texts[0]).toBe("Inner notice");
    expect(entries[0].texts[1]).toContain("Apache License");
  });

  it("groups Google libraries of one family and terms into one row", () => {
    const { entries, google } = androidEntries(
      {
        components: [
          component("com.google.android.gms", "play-services-base", [
            terms("base"),
          ]),
          component("com.google.android.gms", "play-services-tasks", [
            terms("tasks"),
          ]),
        ],
      },
      [],
    );
    expect(entries).toEqual([]);
    expect(google).toHaveLength(1);
    expect(google[0].name).toBe("Play services");
    expect(google[0].packages).toHaveLength(2);
  });

  it("fails on an artifact without a licence", () => {
    const problems = [];
    androidEntries(
      { components: [component("org.x", "none", [child])] },
      problems,
    );
    expect(problems[0]).toContain("org.x:none 1.0");
  });

  it("adds what is compiled into a prebuilt artifact", () => {
    const { entries } = androidEntries(
      {
        components: [
          component("com.facebook.react", "react-android", [parent]),
        ],
      },
      [],
    );
    expect(entries.map((e) => e.name)).toContain("Folly");
  });

  it("returns artifacts from npm packages as directories", () => {
    const local = "/r/node_modules/expo-x/local-maven-repo/x.aar";
    const result = androidEntries(
      { components: [component("expo", "x", [], [local])] },
      [],
    );
    expect(result.packageDirs).toEqual([local]);
    expect(result.entries).toEqual([]);
  });

  /** An artifact that lists third-party code the way Google's do. */
  const listing = (name, parts) => {
    const index = {};
    let all = "";
    for (const [part, text] of Object.entries(parts)) {
      index[part] = {
        start: Buffer.byteLength(all),
        length: Buffer.byteLength(text),
      };
      all += text;
    }
    return file(
      `gradle/${name}.aar`,
      zip({
        "third_party_licenses.json": JSON.stringify(index),
        "third_party_licenses.txt": all,
      }),
    );
  };
  const gpl = "GNU GENERAL PUBLIC LICENSE\nVersion 2, June 1991\n";

  it("fails on copyleft inside an artifact until an override allows it", () => {
    const parts = component(
      "org.x",
      "lib",
      [parent],
      [listing("gpl", { readline: gpl })],
    );
    const problems = [];
    androidEntries({ components: [parts] }, problems, {});
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatch(/org\.x:lib 1\.0.*readline.*GPL-2\.0/);

    const allowed = [];
    const { entries } = androidEntries({ components: [parts] }, allowed, {
      readline: { found: "GPL-2.0", licence: "MIT", source: "asked" },
    });
    expect(allowed).toEqual([]);
    expect(entries.find((e) => e.name === "readline").licence).toBe("MIT");
  });

  it("keeps Google's terms out of the libraries", () => {
    const play = "Play Core Software Development Kit Terms of Service\n1. ...";
    const found = listing("terms", { "Play Core SDK": play, small: "MIT" });
    const listed = androidEntries(
      {
        components: [
          component(
            "com.google.android.play",
            "core-common",
            [terms("core")],
            [found],
          ),
        ],
      },
      [],
    );
    expect(listed.entries.map((e) => e.name)).toEqual(["small"]);
    expect(listed.google).toHaveLength(1);

    const stray = androidEntries(
      { components: [component("org.x", "lib", [parent], [found])] },
      [],
    );
    expect(stray.google.map((g) => g.name)).toEqual(["Play Core SDK"]);
  });

  it("puts Play Core and in-app updates under one terms page in one row", () => {
    const at = (name) =>
      file(
        `poms/play-${name}.pom`,
        pom(
          "Play Core Software Development Kit Terms",
          "https://developer.android.com/guide/playcore/license",
        ),
      );
    const { google } = androidEntries(
      {
        components: ["core-common", "app-update"].map((n) =>
          component("com.google.android.play", n, [at(n)]),
        ),
      },
      [],
    );
    expect(google.map((g) => [g.name, g.packages.length])).toEqual([
      ["Play in-app updates", 2],
    ]);
    expect(googleFamily("com.android.installreferrer", "installreferrer")).toBe(
      "Play Install Referrer",
    );
  });

  it("takes a title from a pom only when it is a plain name", () => {
    const named = (name) =>
      parsePom(
        pom(
          "MIT",
          "",
          `<name>${name}</name><developers><developer><name>Ada</name></developer></developers>`,
        ),
      ).name;
    expect(named("Kotlin Stdlib")).toBe("Kotlin Stdlib");
    expect(named("kolibri-android")).toBeUndefined();
    expect(named(["$", "{project.artifactId}"].join(""))).toBeUndefined();
    expect(parsePom(pom("MIT")).name).toBeUndefined();
  });

  it("adds ZXing's inner parts only with its artifact", () => {
    expect(embeddedEntries(["org.x:lib"])).toEqual([]);
    const names = embeddedEntries(["io.github.zxing-cpp:android"]).map(
      (e) => e.name,
    );
    expect(names).toEqual([
      "libzueci (in ZXing-C++)",
      "Hoehrmann UTF-8 decoder (in ZXing-C++)",
    ]);
  });

  it("stops on a new native dependency of React Native", () => {
    const problems = [];
    checkReactNativeDependencies(
      '[versions]\n# Native Dependencies\nfmt="1"\nshiny="2"\n\n[libraries]\nx = 1',
      problems,
    );
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain("shiny");
  });
});
