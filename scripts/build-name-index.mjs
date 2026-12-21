#!/usr/bin/env node
/**
 * Builds the Problem Setter's (the problem-set builder's) reverse name index: OpenChemLib ID code (stereo-sensitive) → one name,
 * from the offline name dictionary (data/names/dictionary.tsv.gz, see data/names/README.md). The game build
 * runs it (`pnpm build:game`) and writes the index into the game's dist as a static asset the builder page
 * fetches lazily, on its first name lookup; the game itself never fetches it.
 *
 *     node scripts/build-name-index.mjs --out apps/desktop/dist/builder/name-index.json [--dictionary <path>]
 *
 * Name choice per dictionary row is deterministic:
 * - a name needs positive chemical-name provenance: column 5, names upstream's OPSIN understood. Column 2 mixes
 *   labels, aliases and single-ingredient brand names, and nothing in the dictionary verifies separately that one
 *   of its names is a chemical name, so column 2 is never a source on its own;
 * - a name the row marks in column 2 with the README's leading `!` (a lookup preference upstream kept, which
 *   brands carry too: "!xanax") is never suggested, from either column;
 * - a racemate descriptor at the start of a name ((RS)-, (+/-)-, (±)-, rac-, DL-) is read off it first, in both
 *   columns: the row states no configuration, so "(RS)-acetoin" offers "acetoin" (acetoin's only lowercase
 *   column-5 names are otherwise "acetyl methyl carbinol" and "gamma-hydroxy-beta-oxobutane");
 * - a candidate must look like an English chemical name: printable ASCII, 3 to 60 characters, starting with a
 *   lowercase letter, a digit or a locant (N-, N,N-, O-), with no other capital letter (German nouns and trade
 *   names are capitalised, abbreviations and codes are capitals), no run of three digits (registry codes), no
 *   inverted ", " form, no brackets, no "+"/"±", no German "-benzol/-toluol/-xylol" ending, and none of a few
 *   words that mark a product rather than a compound (waste, homopolymer, patch, salt, hydrate, ...);
 * - column 5's eligible names, less the marked ones, are the candidates; a row with none gets no name, and the
 *   tutor types one. A lowercase brand name and a chemical name cannot be told apart in column 2 ("xanax",
 *   "!xanax", "xanax|alprazolam" are all left for the tutor);
 * - among those, the common English name first. The dictionary marks no row's English name (column 2 mixes English
 *   and German labels and aliases, column 5 is in alphabetical order), so it is ranked by what the rows offer:
 *   1. not a non-English spelling: a name is set aside when its row also offers the English spelling of it as a
 *      candidate, spaces and hyphens not compared ("N-nitroso-piperidin" beside "N-nitrosopiperidine",
 *      "dimethylsulfoxid" beside "dimethyl sulfoxide"; a German plural in column 2, "Phenole", never sets aside
 *      "phenol", since only candidates count), found by the
 *      German-to-English spelling changes chin→quin, z→c and k→c, then the English endings -e (pyrrol → pyrrole,
 *      pyridin, indol, benzen), -in → -ene (naphthalin → naphthalene) and -ol → -ene (styrol → styrene);
 *   2. not a class name or an archaic alias: a bare Hantzsch-Widman stem (azole, azine, m-diazine, oxole), a
 *      "carbinol" name (carbinol for methanol) or a "carboxy...ane" name (carboxyethane);
 *   3. not written with the abbreviated prefix i- (i-propanol: isopropanol is the same name in full);
 *   4. a one-word name other compounds' names are built on: one that at least WIDELY_USED other rows hold a name
 *      ending with, joined to a prefix without a space (2-methylthiophene, triphenylmethanol, 1-methylpyrrole).
 *      Names of several words are not ranked by this: their endings match functional-class names of other
 *      compounds that are not built on them ("cyclohexanecarbonyl chloride" is no use of "carbonyl chloride",
 *      which would otherwise outrank phosgene). Upstream OPSIN parsed every candidate back to the row's
 *      structure, so this only ranks equally correct names by use. It is a threshold, not a count: small counts are noise (a few systematic names end in "oxidane", none in
 *      "water"; CAS-style "...acetic acid methyl ester" names outnumber "...methyl acetate" ones);
 *   5. a name in both columns, then the shortest (spaces and hyphens not counted), then fewer digits, then fewer
 *      words, then alphabetical order;
 * - after ranking, a small reviewed override table (NAME_OVERRIDES) replaces the ranked name for a few rows where
 *   the ranking picks a worse name than the common one ("Homoproline" for pipecolic acid). An override is keyed by
 *   the row's own InChIKey (column 4, the dictionary's canonical ID), never by display text. It must be one of the
 *   row's own names (either column, racemate descriptor read off, exactly as written), pass eligibleName and not be
 *   marked `!` in the row; and, like a ranked name, it must have column 5's provenance and must not be a
 *   non-English spelling of another candidate of the row (foreignSpelling, the ranking's own check). So an
 *   unmarked lowercase brand from column 2 ("xanax") or a flagged spelling ("pyrrol" beside "pyrrole") is refused.
 *   Only those last two checks can be waived, one per entry, by a recorded exception that states its reason and
 *   the names the dictionary's own name->structure lookup must resolve to the row's structure (the test checks
 *   that); an exception whose check passes anyway is refused as stale. An override that fails stops the build
 *   (applyOverride throws). Once the index is final, every override whose row was read must name that row's ID
 *   code: an unreadable row, a row the index skips, or an ID code left ambiguous by another row stops the build
 *   with the override named. On the committed dictionary an override that matches no row stops the build too, so
 *   a stale entry is seen rather than silently ignored;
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

/** A name with its spaces and hyphens removed: "N-nitroso-piperidin" and "N-nitrosopiperidin" are one spelling. */
const withoutSeparators = name => name.replace(/[\s-]/g, "");

/** German-to-English spelling changes, each tried on its own (chinolin → quinolin, azetaldehyd → acetaldehyd). */
const SPELLING_CHANGES = [[/^chin/, "quin"], [/z/g, "c"], [/k/g, "c"]];

/**
 * Whether a name is a non-English spelling of another name its row offers as a candidate (`others`: the row's
 * candidates, lowercased): the name itself or one German-to-English spelling change of it, given an English ending.
 * Only candidates count, so a German plural in column 2 ("Phenole") never sets aside the English "phenol".
 * Spaces and hyphens are not compared, so "N-nitroso-piperidin" is a spelling of "N-nitrosopiperidine" and
 * "dimethylsulfoxid" of "dimethyl sulfoxide"; the name chosen is still shown as the row writes it.
 */
export function foreignSpelling(name, others) {
  const lower = name.toLowerCase();
  const flatOthers = new Set([...others].map(withoutSeparators));
  const flatLower = withoutSeparators(lower);
  const stems = new Set([lower, ...SPELLING_CHANGES.map(([from, to]) => lower.replace(from, to))]);
  for (const stem of stems) {
    const english = [`${stem}e`];
    if (stem.endsWith("in")) english.push(`${stem.slice(0, -2)}ene`);
    if (stem.endsWith("ol")) english.push(`${stem.slice(0, -2)}ene`);
    if (stem !== lower) english.push(stem);
    if (english.some(candidate => withoutSeparators(candidate) !== flatLower && flatOthers.has(withoutSeparators(candidate)))) return true;
  }
  return false;
}

/**
 * Whether a name is a class name or an archaic alias rather than the compound's own name: a bare Hantzsch-Widman
 * stem with at most a locant and a multiplier (azole for pyrrole, m-diazine for pyrimidine), a "carbinol" name, or
 * a "carboxy...ane" name.
 */
export function classOrArchaicName(name) {
  const lower = name.toLowerCase();
  return /^(?:[\d,]+-|[omp]-)?(?:di|tri|tetra)?(?:az|ox|thi)(?:ole|ine|ol|in)$/.test(lower) ||
    /carbinol/.test(lower) || /^carboxy[a-z]*ane$/.test(lower);
}

/** How many other rows must build a name on a candidate before it counts as widely used (rank 4). */
export const WIDELY_USED = 10;

/**
 * A racemate descriptor at the start of a name: (RS)-, (+/-)-, (+-)-, (±)-, rac-, DL- or dl- and nothing else
 * ("(2RS,3SR)-" and per-centre descriptors are kept). Every row the index reads states no configuration, so its
 * structure is the compound without the descriptor: "(RS)-acetoin" offers "acetoin". The rest must still pass
 * eligibleName and must not be marked `!`, so brand filtering is unchanged.
 */
const RACEMATE_PREFIX = /^(?:\(RS\)|\(\+\/-\)|\(\+-\)|\(±\)|rac|DL|dl)-(?=\S)/;

/** A name without a leading racemate descriptor (RACEMATE_PREFIX). */
export const withoutRacemate = name => name.replace(RACEMATE_PREFIX, "");

/** A name written with the abbreviated prefix i- (i-propanol). */
const abbreviatedPrefix = name => /^i-/.test(name);

/**
 * The one name a dictionary row gives its compound, or undefined (see the module comment). A racemate descriptor
 * is read off every name of both columns first (withoutRacemate). Only column 5 holds
 * names with chemical-name provenance (OPSIN understood them, data/names/README.md). Column 2 is read only for its
 * `!` markers (a marked name is a lookup preference, which brands carry too, "!xanax", and is never suggested,
 * whichever column also holds it). `usage` gives a name's count of other
 * rows whose names are built on it (nameUsage).
 */
export function chooseName(nameColumn = "", opsinColumn = "", usage = new Map()) {
  const strip = raw => withoutRacemate(raw.replace(/^!/, "").trim());
  const raw = nameColumn.split("|").map(name => name.trim()).filter(Boolean);
  const second = new Set(raw.map(strip).filter(Boolean));
  const marked = new Set(raw.filter(name => name.startsWith("!")).map(name => strip(name).toLowerCase()).filter(Boolean));
  const fifth = new Set(opsinColumn.split("|").map(strip).filter(Boolean));
  const candidates = [...fifth].filter(name => eligibleName(name) && !marked.has(name.toLowerCase()));
  if (candidates.length === 0) return undefined;
  const others = new Set(candidates.map(name => name.toLowerCase()));
  const foreign = new Map(candidates.map(name => [name, foreignSpelling(name, others) ? 1 : 0]));
  const archaic = new Map(candidates.map(name => [name, classOrArchaicName(name) ? 1 : 0]));
  const rare = name => ((usage.get(name.toLowerCase()) ?? 0) >= WIDELY_USED ? 0 : 1);
  const both = name => (second.has(name) && fifth.has(name) ? 0 : 1);
  candidates.sort((a, b) => foreign.get(a) - foreign.get(b) || archaic.get(a) - archaic.get(b) ||
    (abbreviatedPrefix(a) ? 1 : 0) - (abbreviatedPrefix(b) ? 1 : 0) || rare(a) - rare(b) ||
    both(a) - both(b) || letters(a) - letters(b) || digits(a) - digits(b) || words(a) - words(b) ||
    (a < b ? -1 : a > b ? 1 : 0));
  return capitalised(candidates[0]);
}

/** A name with a capital first letter when it starts with two lowercase letters ("acetone" → "Acetone"; "p-bromoanisole" stays). */
const capitalised = name => (/^[a-z]{2}/.test(name) ? name[0].toUpperCase() + name.slice(1) : name);

/**
 * Reviewed overrides, applied after ranking (see the module comment). Each is keyed by the row's InChIKey
 * (dictionary column 4); `name` is written as the row writes it and capitalised as the index capitalises every
 * name; `ranked` is what the ranking chose on the 2026-11-09 snapshot, kept for review. An `exception` waives one
 * check (`waives`: "provenance", the name is not in column 5, or "spelling", foreignSpelling flags it) for a
 * recorded `reason`; `resolvedBy` lists names that the dictionary's name->structure lookup
 * (document-workflow-core createNameDictionary) must resolve to this row's structure, checked by the test.
 */
export const NAME_OVERRIDES = Object.freeze([
  {
    inchiKey: "HXEACLLIILLPRG-UHFFFAOYSA-N", name: "pipecolic acid", ranked: "Homoproline",
    exception: {
      waives: "provenance",
      reason: "column 2 only, written \"DL-pipecolic acid\" and \"(+/-)-pipecolic acid\" (racemate descriptor read off): the common trivial name of piperidine-2-carboxylic acid; the dictionary's name lookup resolves both written forms to this structure",
      resolvedBy: ["DL-pipecolic acid", "(+/-)-pipecolic acid"]
    }
  },
  { inchiKey: "MLYMSIKVLAPCAK-UHFFFAOYSA-N", name: "3-amino-5-methylhexanoic acid", ranked: "Beta-homoleucine" },
  { inchiKey: "UWSDONTXWQOZFN-UHFFFAOYSA-N", name: "N-nitrosopiperidine", ranked: "Nitrosopiperidine" },
  {
    inchiKey: "HIMXGTXNXJYFGB-UHFFFAOYSA-N", name: "alloxan", ranked: "Alloxane",
    exception: {
      waives: "spelling",
      reason: "the spelling check reads \"alloxan\" as a German form of the row's \"alloxane\", but alloxan is the English name and alloxane the variant; the dictionary's name lookup resolves \"alloxan\" to this structure",
      resolvedBy: ["alloxan"]
    }
  },
  {
    inchiKey: "PYZSVQVRHDXQSL-UHFFFAOYSA-N", name: "dithianon", ranked: "Dithianone",
    exception: {
      waives: "spelling",
      reason: "the spelling check reads \"dithianon\" as a German form of the row's \"dithianone\", but dithianon is the fungicide's English common name and dithianone the variant; the dictionary's name lookup resolves \"dithianon\" to this structure",
      resolvedBy: ["dithianon"]
    }
  },
  { inchiKey: "RTZKZFJDLAIYFH-UHFFFAOYSA-N", name: "diethyl ether", ranked: "Ethoxyethane" },
  { inchiKey: "WVDDGKGOMKODPV-UHFFFAOYSA-N", name: "benzyl alcohol", ranked: "Benzenemethanol" }
].map(entry => Object.freeze(entry.exception
  ? { ...entry, exception: Object.freeze({ ...entry.exception, resolvedBy: Object.freeze([...entry.exception.resolvedBy]) }) }
  : entry)));

/**
 * The name a row gets once overrides apply: `ranked` (chooseName's result, possibly undefined) unless an override
 * is keyed by the row's InChIKey. Throws when that override is not one of the row's own names, fails
 * eligibleName, is marked `!` in the row (a brand or lookup preference), lacks column 5's provenance or is a
 * non-English spelling of another candidate (unless a recorded exception waives that one check), or carries an
 * exception whose check passes anyway.
 */
export function applyOverride(inchiKey, nameColumn = "", opsinColumn = "", ranked, overrides = NAME_OVERRIDES) {
  const override = inchiKey ? overrides.find(entry => entry.inchiKey === inchiKey) : undefined;
  if (!override) return ranked;
  const strip = raw => withoutRacemate(raw.replace(/^!/, "").trim());
  const raw = `${nameColumn}|${opsinColumn}`.split("|").map(name => name.trim()).filter(Boolean);
  const own = new Set(raw.map(strip));
  const marked = new Set(raw.filter(name => name.startsWith("!")).map(name => strip(name).toLowerCase()));
  const fifth = new Set(opsinColumn.split("|").map(strip).filter(Boolean));
  const refuse = why => {
    throw new Error(`build-name-index: override "${override.name}" for ${inchiKey} refused: ${why}`);
  };
  if (!own.has(override.name)) refuse("not one of the row's own names");
  if (!eligibleName(override.name)) refuse("not an English-looking chemical name (eligibleName)");
  if (marked.has(override.name.toLowerCase())) refuse("marked `!` in the row (a brand or lookup preference)");
  const waives = override.exception?.waives;
  if (override.exception) {
    if (waives !== "provenance" && waives !== "spelling") refuse(`unknown exception "${waives}"`);
    if (typeof override.exception.reason !== "string" || override.exception.reason.trim() === "") refuse("exception without a reason");
    if (!Array.isArray(override.exception.resolvedBy) || override.exception.resolvedBy.length === 0) refuse("exception without names to resolve");
  }
  const provenance = fifth.has(override.name);
  if (!provenance && waives !== "provenance") refuse("not in column 5, so no English chemical-name provenance (OPSIN's)");
  if (provenance && waives === "provenance") refuse("stale exception: the name is in column 5");
  // The ranking's own spelling check, against the row's candidates and the override itself.
  const candidates = [...fifth].filter(name => eligibleName(name) && !marked.has(name.toLowerCase()));
  const others = new Set([...candidates, override.name].map(name => name.toLowerCase()));
  const foreign = foreignSpelling(override.name, others);
  if (foreign && waives !== "spelling") refuse("a non-English spelling of another of the row's names (foreignSpelling)");
  if (!foreign && waives === "spelling") refuse("stale exception: the spelling check passes");
  return capitalised(override.name);
}

/** A row's names, both columns, `!` markers stripped, lowercased. */
function rowNames(nameColumn = "", opsinColumn = "") {
  return new Set(`${nameColumn}|${opsinColumn}`.split("|").map(name => name.replace(/^!/, "").trim().toLowerCase()).filter(Boolean));
}

/**
 * For every eligible one-word column-5 name (lowercased), how many OTHER rows hold a name that ends with it joined to a
 * prefix without a space ("2-methylthiophene", "triphenylmethanol"; the row's own names never count for it). Rows
 * are counted once each, so a row's many aliases weigh as one.
 */
export function nameUsage(rows) {
  const candidates = new Set();
  for (const { opsinColumn } of rows) {
    for (const name of (opsinColumn ?? "").split("|")) {
      const stripped = name.replace(/^!/, "").trim();
      if (eligibleName(stripped) && !/\s/.test(stripped)) candidates.add(stripped.toLowerCase());
    }
  }
  const usage = new Map();
  for (const { nameColumn, opsinColumn } of rows) {
    const names = rowNames(nameColumn, opsinColumn);
    const builtOn = new Set();
    for (const name of names) {
      for (let at = 1; at < name.length; at++) {
        if (/\s/.test(name[at - 1])) continue;
        const ending = name.slice(at);
        if (candidates.has(ending) && !names.has(ending)) builtOn.add(ending);
      }
    }
    for (const ending of builtOn) usage.set(ending, (usage.get(ending) ?? 0) + 1);
  }
  return usage;
}

/**
 * The index of a dictionary's text: { format, entries } with entries an object from ID code to name, keys in
 * sorted order; and counts of what was read, skipped and found ambiguous.
 */
export function buildNameIndex(tsvText, OCL, overrides = NAME_OVERRIDES) {
  const names = new Map();
  const ambiguous = new Set();
  const used = new Set();
  // Rows an override is keyed to: the override, and the row's ID code once read (or why it has none).
  const claimed = [];
  const stats = { rows: 0, named: 0, skippedParts: 0, skippedStereo: 0, skippedNoName: 0, unreadable: 0, ambiguous: 0, overridden: 0 };
  const rows = tsvText.split("\n").filter(Boolean).map(line => {
    const [smiles, nameColumn, , inchiKey, opsinColumn] = line.split("\t");
    return { smiles, nameColumn, inchiKey: inchiKey?.trim(), opsinColumn };
  });
  const usage = nameUsage(rows);
  for (const { smiles, nameColumn, inchiKey, opsinColumn } of rows) {
    stats.rows++;
    const override = inchiKey ? overrides.find(entry => entry.inchiKey === inchiKey) : undefined;
    const claim = override ? { override, idcode: undefined, why: undefined } : undefined;
    if (claim) {
      used.add(inchiKey);
      claimed.push(claim);
    }
    if (!smiles || smiles.length > 400) {
      stats.unreadable++;
      if (claim) claim.why = "its row's SMILES is missing or too long";
      continue;
    }
    if (smiles.includes(".")) {
      stats.skippedParts++;
      if (claim) claim.why = "its row is of several parts";
      continue;
    }
    if (/[@/\\]/.test(smiles)) {
      stats.skippedStereo++;
      if (claim) claim.why = "its row states a configuration";
      continue;
    }
    const ranked = chooseName(nameColumn, opsinColumn, usage);
    const name = applyOverride(inchiKey, nameColumn, opsinColumn, ranked, overrides);
    if (override && name !== ranked) stats.overridden++;
    if (name === undefined) {
      stats.skippedNoName++;
      continue;
    }
    let idcode;
    try {
      idcode = OCL.Molecule.fromSmiles(smiles).getIDCode();
    } catch {
      idcode = undefined;
    }
    if (!idcode) {
      stats.unreadable++;
      if (claim) claim.why = `its row's SMILES "${smiles}" is unreadable`;
      continue;
    }
    if (claim) claim.idcode = idcode;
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
  // Every override whose row was read must name that row's ID code in the final index.
  const missing = claimed.filter(({ override, idcode }) => idcode === undefined || names.get(idcode) !== capitalised(override.name))
    .map(({ override, idcode, why }) => `"${override.name}" (${override.inchiKey}): ${why ?? (ambiguous.has(idcode)
      ? "its ID code is ambiguous, another row of the same structure gives another name"
      : `its ID code is named "${names.get(idcode)}"`)}`);
  if (missing.length > 0) {
    throw new Error(`build-name-index: ${missing.length} override(s) missing from the final index: ${missing.join("; ")}; review NAME_OVERRIDES against the dictionary`);
  }
  const entries = {};
  for (const idcode of [...names.keys()].sort()) {
    entries[idcode] = names.get(idcode);
    stats.named++;
  }
  stats.ambiguous = ambiguous.size;
  const unusedOverrides = overrides.filter(entry => !used.has(entry.inchiKey)).map(entry => entry.inchiKey);
  return { index: { format: NAME_INDEX_FORMAT, entries }, stats, unusedOverrides };
}

function argument(args, flag) {
  const at = args.indexOf(flag);
  return at >= 0 ? args[at + 1] : undefined;
}

export function main(args = process.argv.slice(2)) {
  const out = argument(args, "--out");
  if (!out) throw new Error("usage: node scripts/build-name-index.mjs --out <path> [--dictionary <path>]");
  const given = argument(args, "--dictionary");
  const dictionary = given ?? resolve(repoRoot, "data/names/dictionary.tsv.gz");
  const started = Date.now();
  const text = gunzipSync(readFileSync(dictionary)).toString("utf8");
  const { index, stats, unusedOverrides } = buildNameIndex(text, loadOpenChemLib());
  if (unusedOverrides.length > 0) {
    const message = `build-name-index: ${unusedOverrides.length} override(s) matched no row: ${unusedOverrides.join(", ")}`;
    // The committed dictionary must use every reviewed override; a dictionary given for a test or trial only warns.
    if (given === undefined) throw new Error(`${message}; review NAME_OVERRIDES against the dictionary`);
    process.stderr.write(`${message}\n`);
  }
  const json = `${JSON.stringify(index)}\n`;
  mkdirSync(dirname(resolve(out)), { recursive: true });
  writeFileSync(out, json);
  process.stderr.write(`build-name-index: ${stats.named} names from ${stats.rows} rows (${stats.overridden} by override, ${stats.ambiguous} ambiguous ID codes, ${stats.skippedParts} rows of several parts, ${stats.skippedStereo} stating stereo, ${stats.skippedNoName} without an English chemical name, ${stats.unreadable} unreadable); ${json.length} bytes in ${((Date.now() - started) / 1000).toFixed(1)} s -> ${out}\n`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) main();
