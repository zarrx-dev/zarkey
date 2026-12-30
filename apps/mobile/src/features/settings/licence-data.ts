// The third-party licences of this build. generated/licences.json is written by
// scripts/licences/app.mjs in release builds and is not in git. Both files are
// read only when a licences screen asks, never at start-up.

export type LicenceRow = {
  name: string;
  licence: string;
  /** What the row covers. */
  packages: string[];
  /** Indexes into the texts; empty when this build has no generated file. */
  texts: number[];
};

export type GoogleRow = { name: string; url: string; packages: string[] };

export type Licences = {
  texts: string[];
  libraries: LicenceRow[];
  data: LicenceRow[];
  google: GoogleRow[];
};

export type LicenceGroup = "libraries" | "data";

function isStrings(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((v) => typeof v === "string");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

export function isLicences(value: unknown): value is Licences {
  if (!isRecord(value)) return false;
  const { texts, libraries, data, google } = value;
  if (!isStrings(texts)) return false;
  const rows = (list: unknown) =>
    Array.isArray(list) &&
    list.every(
      (row) =>
        isRecord(row) &&
        typeof row.name === "string" &&
        typeof row.licence === "string" &&
        isStrings(row.packages) &&
        Array.isArray(row.texts) &&
        row.texts.every((i) => typeof texts[i as number] === "string"),
    );
  return (
    rows(libraries) &&
    rows(data) &&
    Array.isArray(google) &&
    google.every(
      (row) =>
        isRecord(row) &&
        typeof row.name === "string" &&
        typeof row.url === "string" &&
        isStrings(row.packages),
    )
  );
}

/** Local builds have no generated file: the fonts and data rows alone. */
function assetsOnly(): Licences {
  const assets =
    require("../../../../../scripts/licences/data/assets.json") as {
      name: string;
      licence: string;
    }[];
  return {
    texts: [],
    libraries: [],
    data: assets.map(({ name, licence }) => ({
      name,
      licence,
      packages: [],
      texts: [],
    })),
    google: [],
  };
}

let loaded: Licences | undefined;

export function loadLicences(): Licences {
  if (loaded) return loaded;
  try {
    // Metro allows a missing module inside a try block.
    const generated: unknown = require("./generated/licences.json");
    if (isLicences(generated)) loaded = generated;
  } catch {
    // Not generated.
  }
  loaded ??= assetsOnly();
  return loaded;
}

/** The text page of one row: what it covers, then every licence text. */
export function licenceDocument(
  group: LicenceGroup,
  index: number,
): { title: string; parts: string[] } | null {
  const licences = loadLicences();
  const row = licences[group][index];
  if (!row) return null;
  return {
    title: row.name,
    parts: [
      row.packages.join("\n"),
      ...row.texts.map((i) => licences.texts[i] ?? ""),
    ].filter(Boolean),
  };
}

const CHUNK = 3000;

/** Cuts long texts at blank lines, so the page draws only what is near. */
export function textChunks(parts: string[]): string[] {
  const chunks: string[] = [];
  for (const part of parts) {
    let chunk = "";
    for (const paragraph of part.split("\n\n")) {
      if (chunk && chunk.length + paragraph.length > CHUNK) {
        chunks.push(chunk);
        chunk = "";
      }
      chunk = chunk ? `${chunk}\n\n${paragraph}` : paragraph;
    }
    if (chunk) chunks.push(chunk);
  }
  return chunks;
}
