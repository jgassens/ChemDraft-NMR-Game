#!/usr/bin/env node
/**
 * Builds the problem-set builder's reverse name index: OpenChemLib ID code (stereo-sensitive) → one name,
 * from the offline name dictionary (data/names/dictionary.tsv.gz, see data/names/README.md). The game build
 * runs it (`pnpm build:game`) and writes the index into the game's dist as a static asset the builder page
 * fetches lazily, on its first name lookup; the game itself never fetches it.
 *
 *     node scripts/build-name-index.mjs --out apps/desktop/dist/builder/name-index.json [--dictionary <path>]
 *
 * Name choice per dictionary row is deterministic:
 * - a name needs positive chemical-name provenance: column 5 (names upstream's OPSIN understood), or a column-2
 *   name with the README's leading `!` marker (a name upstream preferred); the marker is stripped from the name;
 * - a candidate must look like an English chemical name: printable ASCII, 3 to 60 characters, starting with a
 *   lowercase letter, a digit or a locant (N-, N,N-, O-), with no other capital letter (German nouns and trade
 *   names are capitalised, abbreviations and codes are capitals), no run of three digits (registry codes), no
 *   inverted ", " form, no brackets, no "+"/"±", no German "-benzol/-toluol/-xylol" ending, and none of a few
 *   words that mark a product rather than a compound (waste, homopolymer, patch, salt, hydrate, ...);
 * - column 5's eligible names are the candidates; a row with none falls back to column 2 only when exactly one
 *   eligible `!`-marked name is there once every name the row also spells with a capital (a brand: "Xanax") is
 *   set aside, and otherwise gets no name. An unmarked column-2 name is never suggested on its own: a lowercase
 *   brand name and a chemical name cannot be told apart ("xanax", "xanax|alprazolam" are left for the tutor);
 * - among those: a name in both columns first, then the shortest (spaces and hyphens not counted), then fewer
 *   digits, then fewer words, then alphabetical order;
 * - the chosen name gets a capital first letter when it starts with two lowercase letters ("acetone" →
 *   "Acetone"; "p-bromoanisole" stays).
 * Rows of several parts (a '.' in the SMILES) and rows with no candidate are skipped, and so are rows whose
 * SMILES states a configuration ('@', '/' or '\'): the builder refuses every target that states one, so no
 * builder target can have their ID code. The index stays stereo-sensitive (its keys are full ID codes, read by
 * OpenChemLib exactly as the builder reads its targets: a stereo-free row never names a stereo target and the
 * reverse). An ID code that two named rows share is ambiguous and gets no name unless both choose the same one.
 *
 * The builder looks up Mark Elliott's built-in problem names first (nameLookup.ts); this index comes second,
 * and a miss leaves the name box empty for the tutor.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { gunzipSync } from "node:zlib";

export const NAME_INDEX_FORMAT = "chemdraft-builder-name-index.v1";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");

/** OpenChemLib, as the game bundles it (a dependency of apps/desktop, not of the workspace root). */
export function loadOpenChemLib() {
  return createRequire(resolve(repoRoot, "apps/desktop/package.json"))("openchemlib");
}

const PRODUCT_WORDS = /\b(?:waste|homopolymer|polymer|patch|salt|hydrate|monohydrate|dihydrate|anhydrous|solution|technical|grade|reagent|usp|nf|jp|ep|bp|tablets?|injection)\b/i;

/** Whether a name looks like an English chemical name (see the module comment). */
export function eligibleName(name) {
  if (!/^[\x20-\x7e]{3,60}$/.test(name)) return false;
  if (!/^(?:[a-z]|\d|[NOSP](?:,[NOSP])*-)/.test(name)) return false;
  // Locants (N-, N,N'-, O-, S-) are the only capitals a name keeps.
  if (/[A-Z]/.test(name.replace(/(^|[^A-Za-z])[NOSP](?=[,'-])/g, "$1"))) return false;
  if (/\d{3,}/.test(name) || /, /.test(name) || /[[\]{}+]/.test(name) || /\s{2,}/.test(name)) return false;
  if (/(?:benzol|toluol|xylol)$/i.test(name)) return false;
  if (PRODUCT_WORDS.test(name)) return false;
  if ((name.match(/[A-Za-z]/g) ?? []).length < 3) return false;
  return true;
}

const letters = name => name.replace(/[\s-]/g, "").length;
const digits = name => (name.match(/\d/g) ?? []).length;
const words = name => name.split(/\s+/).length;

/**
 * The one name a dictionary row gives its compound, or undefined (see the module comment). Column 5 holds names
 * OPSIN already understood (data/names/README.md): those are chemical names by provenance, and are taken first.
 * Column 2 mixes labels, aliases and single-ingredient brand names that the eligibility rule cannot tell apart
 * ("xanax", "xanax|alprazolam"), so a row with no eligible column-5 name is named from column 2 only by a name
 * with positive provenance: the README's `!` marker (upstream preferred it), and only when exactly one such
 * eligible name is left once every name the row also spells with a capital ("Xanax") is set aside. Otherwise the
 * row gets no name and the tutor types one.
 */
export function chooseName(nameColumn = "", opsinColumn = "") {
  const strip = raw => raw.replace(/^!/, "").trim();
  const raw = nameColumn.split("|").map(name => name.trim()).filter(Boolean);
  const second = new Set(raw.map(strip).filter(Boolean));
  const preferred = new Set(raw.filter(name => name.startsWith("!")).map(strip).filter(Boolean));
  const fifth = new Set(opsinColumn.split("|").map(strip).filter(Boolean));
  let candidates = [...fifth].filter(eligibleName);
  if (candidates.length === 0) {
    const capitalised = new Set([...second, ...fifth].filter(name => /^[A-Z]/.test(name)).map(name => name.toLowerCase()));
    candidates = [...preferred].filter(name => eligibleName(name) && !capitalised.has(name.toLowerCase()));
    if (candidates.length !== 1) return undefined;
  }
  const both = name => (second.has(name) && fifth.has(name) ? 0 : 1);
  candidates.sort((a, b) => both(a) - both(b) || letters(a) - letters(b) || digits(a) - digits(b) || words(a) - words(b) ||
    (a < b ? -1 : a > b ? 1 : 0));
  const [best] = candidates;
  return /^[a-z]{2}/.test(best) ? best[0].toUpperCase() + best.slice(1) : best;
}

/**
 * The index of a dictionary's text: { format, entries } with entries an object from ID code to name, keys in
 * sorted order; and counts of what was read, skipped and found ambiguous.
 */
export function buildNameIndex(tsvText, OCL) {
  const names = new Map();
  const ambiguous = new Set();
  const stats = { rows: 0, named: 0, skippedParts: 0, skippedStereo: 0, skippedNoName: 0, unreadable: 0, ambiguous: 0 };
  for (const line of tsvText.split("\n")) {
    if (!line) continue;
    stats.rows++;
    const [smiles, nameColumn, , , opsinColumn] = line.split("\t");
    if (!smiles || smiles.length > 400) {
      stats.unreadable++;
      continue;
    }
    if (smiles.includes(".")) {
      stats.skippedParts++;
      continue;
    }
    if (/[@/\\]/.test(smiles)) {
      stats.skippedStereo++;
      continue;
    }
    const name = chooseName(nameColumn, opsinColumn);
    if (name === undefined) {
      stats.skippedNoName++;
      continue;
    }
    let idcode;
    try {
      idcode = OCL.Molecule.fromSmiles(smiles).getIDCode();
    } catch {
      stats.unreadable++;
      continue;
    }
    if (!idcode) {
      stats.unreadable++;
      continue;
    }
    if (ambiguous.has(idcode)) continue;
    if (names.has(idcode)) {
      if (names.get(idcode) !== name) {
        names.delete(idcode);
        ambiguous.add(idcode);
      }
      continue;
    }
    names.set(idcode, name);
  }
  const entries = {};
  for (const idcode of [...names.keys()].sort()) {
    entries[idcode] = names.get(idcode);
    stats.named++;
  }
  stats.ambiguous = ambiguous.size;
  return { index: { format: NAME_INDEX_FORMAT, entries }, stats };
}

function argument(args, flag) {
  const at = args.indexOf(flag);
  return at >= 0 ? args[at + 1] : undefined;
}

export function main(args = process.argv.slice(2)) {
  const out = argument(args, "--out");
  if (!out) throw new Error("usage: node scripts/build-name-index.mjs --out <path> [--dictionary <path>]");
  const dictionary = argument(args, "--dictionary") ?? resolve(repoRoot, "data/names/dictionary.tsv.gz");
  const started = Date.now();
  const text = gunzipSync(readFileSync(dictionary)).toString("utf8");
  const { index, stats } = buildNameIndex(text, loadOpenChemLib());
  const json = `${JSON.stringify(index)}\n`;
  mkdirSync(dirname(resolve(out)), { recursive: true });
  writeFileSync(out, json);
  process.stderr.write(`build-name-index: ${stats.named} names from ${stats.rows} rows (${stats.ambiguous} ambiguous ID codes, ${stats.skippedParts} rows of several parts, ${stats.skippedStereo} stating stereo, ${stats.skippedNoName} without an English chemical name, ${stats.unreadable} unreadable); ${json.length} bytes in ${((Date.now() - started) / 1000).toFixed(1)} s -> ${out}\n`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) main();
