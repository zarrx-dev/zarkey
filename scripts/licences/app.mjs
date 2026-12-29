// Writes the licences the Android app shows, from what the build really holds.
// Release builds run it after `expo prebuild` and before the Gradle build:
//   node scripts/licences/app.mjs
// For local checks:
//   --skip-android          no Gradle: leaves out the Android libraries
//   --android-json <file>   use a saved output of android-classpath.init.gradle

import { execFileSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { androidEntries, checkReactNativeDependencies } from "./android.mjs";
import { jsEntries, packageRootOf } from "./js.mjs";
import {
  assetRows,
  failOnProblems,
  here,
  mergeRows,
  repoRoot,
  textStore,
} from "./lib.mjs";
import { rustEntries } from "./rust.mjs";

const mobile = join(repoRoot, "apps", "mobile");
const output = join(mobile, "src/features/settings/generated/licences.json");

/** The module paths of the Android bundle, from the source map of an export. */
function bundledModules(dir) {
  execFileSync(
    "npx",
    [
      "expo",
      "export",
      "--platform",
      "android",
      "--source-maps",
      "--no-bytecode",
      "--no-minify",
      "--output-dir",
      dir,
    ],
    { cwd: mobile, stdio: ["ignore", "ignore", "inherit"] },
  );
  const js = join(dir, "_expo", "static", "js", "android");
  const maps = readdirSync(js).filter((f) => f.endsWith(".map"));
  return maps.flatMap((file) => {
    const map = JSON.parse(readFileSync(join(js, file), "utf8"));
    const sources = map.sections
      ? map.sections.flatMap((s) => s.map.sources)
      : map.sources;
    // Paths are relative to the workspace root; virtual modules have none.
    return sources
      .filter((s) => s.includes("node_modules/"))
      .map((s) => (s.startsWith(`${repoRoot}/`) ? s : join(repoRoot, s)));
  });
}

function gradleClasspath(dir) {
  const file = join(dir, "classpath.json");
  execFileSync(
    "./gradlew",
    [
      "--init-script",
      join(here, "android-classpath.init.gradle"),
      ":app:zarkeyLicenceClasspath",
      `-PzarkeyLicenceOut=${file}`,
      "-PreactNativeArchitectures=arm64-v8a",
      "--no-configuration-cache",
      "--no-daemon",
      "--quiet",
    ],
    { cwd: join(mobile, "android"), stdio: "inherit" },
  );
  return JSON.parse(readFileSync(file, "utf8"));
}

function main() {
  const { values } = parseArgs({
    options: {
      "skip-android": { type: "boolean" },
      "android-json": { type: "string" },
    },
  });
  // The EAS hook also runs for iOS, which has no build yet.
  if (process.env.EAS_BUILD_PLATFORM === "ios") return;

  // A stale file must never reach a build when this run fails.
  rmSync(output, { force: true });
  const temp = mkdtempSync(join(tmpdir(), "zarkey-licences-"));
  try {
    const problems = [];

    let android = { entries: [], google: [], packageDirs: [] };
    if (!values["skip-android"]) {
      const saved = values["android-json"];
      const classpath = saved
        ? JSON.parse(readFileSync(resolve(saved), "utf8"))
        : gradleClasspath(temp);
      android = androidEntries(classpath, problems);
    }

    const require = createRequire(join(mobile, "package.json"));
    const reactNative = dirname(require.resolve("react-native/package.json"));
    checkReactNativeDependencies(
      readFileSync(join(reactNative, "gradle/libs.versions.toml"), "utf8"),
      problems,
    );

    const js = jsEntries(
      {
        modules: bundledModules(join(temp, "export")),
        // Native-only packages have no module in the bundle.
        packageDirs: android.packageDirs.map(packageRootOf).filter(Boolean),
      },
      problems,
    );
    const rust = rustEntries(problems);
    failOnProblems(problems);

    const store = textStore();
    const libraries = mergeRows([...js, ...rust, ...android.entries], store);
    const data = assetRows("app", store);
    const json = JSON.stringify({
      texts: store.texts,
      libraries,
      data,
      google: android.google,
    });
    mkdirSync(dirname(output), { recursive: true });
    writeFileSync(output, `${json}\n`);
    console.log(
      `Licences: ${js.length} JavaScript, ${rust.length} Rust, ${android.entries.length} Android entries -> ${libraries.length} libraries, ${data.length} fonts and data, ${android.google.length} Google libraries, ${store.texts.length} texts, ${Math.round(Buffer.byteLength(json) / 1024)} KiB`,
    );
    if (values["skip-android"]) {
      console.log("Android libraries were left out: not for a release build.");
    }
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

main();
