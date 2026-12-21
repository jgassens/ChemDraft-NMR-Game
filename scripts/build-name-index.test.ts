/**
 * The builder's reverse name index (scripts/build-name-index.mjs) against the real offline dictionary, and the
 * builder's lookup (nameLookup.ts) over it: deterministic, ambiguous ID codes unnamed, stereo-sensitive, Mark's
 * names first, a miss left empty.
 */
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gunzipSync, gzipSync } from "node:zlib";
import { writeFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createNameLookup, NAME_INDEX_FORMAT as LOOKUP_FORMAT, nameKeyOf } from "../apps/desktop/src/game/builder/core/nameLookup";
import { createNameDictionary } from "../packages/document-workflow-core/src/nameDictionary";
import {
  applyOverride, buildNameIndex, chooseName, classOrArchaicName, eligibleName, foreignSpelling, loadOpenChemLib, main, NAME_INDEX_FORMAT, NAME_OVERRIDES, nameUsage, WIDELY_USED,
  withoutRacemate
} from "./build-name-index.mjs";

const OCL = loadOpenChemLib();
const dictionaryText = gunzipSync(readFileSync(join(process.cwd(), "data/names/dictionary.tsv.gz"))).toString("utf8");

describe("choosing one name per dictionary row", () => {
  it("takes only English-looking chemical names", () => {
    for (const name of ["acetone", "ethyl acetate", "2-butanol", "p-bromoanisole", "N,N-dimethylacetamide", "tert-butyl methyl ether"]) {
      expect(eligibleName(name), name).toBe(true);
    }
    for (const name of ["Aceton", "Advil", "MEK", "BNZ", "U-18573", "acetic acid, ethyl ester", "(+-)-ibuprofen", "[6]annulene", "nitrobenzol",
      "Rcra waste number U057", "Caffeine patch", "monohydrate caffeine", "cafeína", "ab"]) {
      expect(eligibleName(name), name).toBe(false);
    }
  });

  it("prefers a name in both columns, then the shortest, then fewer digits, then fewer words, then alphabetical", () => {
    expect(chooseName("2-propanone|acetone|dimethyl ketone|propanone", "Aceton|acetone|propanone")).toBe("Acetone");
    expect(chooseName("methyl cyclohexane|methylcyclohexane", "methyl cyclohexane|methylcyclohexane")).toBe("Methylcyclohexane");
    expect(chooseName("4-bromoanisole|p-bromoanisole", "4-bromoanisole|p-bromoanisole")).toBe("p-bromoanisole");
    expect(chooseName("!oxobutane|butanone|2-butanone", "butanone")).toBe("Butanone");
    expect(chooseName("Advil|Nurofen", "Ibuprofen")).toBeUndefined();
  });

  it("ranks the common English name before length: no non-English spelling, class name, archaic alias or i- prefix", () => {
    // The real rows (columns 2 and 5) of pyrrole, naphthalene, pyridine, quinoline, styrene, methanol, propanoic acid and isopropanol.
    expect(chooseName("1-aza-2,4-cyclopentadiene|1H-pyrrole|azole|divinyleneimine|divinylenimine|imidazole|monopyrrole|pyrrhol|pyrrole", "1H-Pyrrol|Azol|Pyrrol|azole|pyrrole"))
      .toBe("Pyrrole");
    expect(chooseName("Albocarbon|Camphor tar|Mothballs|Naphtalin|Naphthaline|Naphthene|Tolboxane|naphthalene|naphthalin|tar camphor|white tar",
      "Naphthalen|Naphthalin|Naphthaline|naphthalene|naphthalin")).toBe("Naphthalene");
    expect(chooseName("Tritisan|azabenzene|piridina|pyridin|pyridine", "Azabenzol|Pyridin|azabenzene|pyridin|pyridine")).toBe("Pyridine");
    expect(chooseName("Leucolin|Quinolein|benzo[b]pyridine|chinolin|quinoline", "1-Azanaphthalin|Chinolin|chinolin|quinoline")).toBe("Quinoline");
    expect(chooseName("styrene|styrol|vinylbenzene", "Styren|Styrol|styrene|styrol|vinylbenzene")).toBe("Styrene");
    expect(chooseName("carbinol|methanol|methyl alcohol", "Carbinol|Methanol|carbinol|methanol|methyl alcohol")).toBe("Methanol");
    expect(chooseName("carboxyethane|propanoic acid|propionic acid", "carboxyethane|ethanecarboxylic acid|propanoic acid|propionic acid")).toBe("Propanoic acid");
    expect(chooseName("i-propanol|isopropanol|isopropyl alcohol", "Isopropanol|i-propanol|isopropanol|isopropyl alcohol")).toBe("Isopropanol");
    expect(chooseName("1,3-diazabenzene|m-diazine|miazine|pyrimidine", "Pyrimidin|m-diazine|pyrimidine")).toBe("Pyrimidine");
  });

  it("finds non-English spellings only against the row's own candidates, and class names by their form", () => {
    const candidates = new Set(["naphthalene", "naphthalin", "pyrrole", "pyrrol", "quinoline", "chinolin", "styrene", "styrol"]);
    for (const name of ["naphthalin", "pyrrol", "chinolin", "styrol"]) expect(foreignSpelling(name, candidates), name).toBe(true);
    for (const name of ["naphthalene", "pyrrole", "quinoline", "styrene"]) expect(foreignSpelling(name, candidates), name).toBe(false);
    // A German plural in column 2 ("Phenole") is not a candidate, so it never sets aside "phenol".
    expect(foreignSpelling("phenol", new Set(["phenol", "benzenol"]))).toBe(false);
    expect(chooseName("Phenole|phenol|benzenol|hydroxybenzene", "Phenol|benzenol|hydroxybenzene|phenol")).toBe("Phenol");
    for (const name of ["azole", "azine", "m-diazine", "1,3-diazine", "oxole", "carbinol", "propyl carbinol", "carboxyethane"]) {
      expect(classOrArchaicName(name), name).toBe(true);
    }
    for (const name of ["pyrrole", "imidazole", "pyrazine", "methanol", "thiophene", "thiourea", "oxazole"]) expect(classOrArchaicName(name), name).toBe(false);
  });

  it("compares spellings without their spaces and hyphens, and shows the chosen name as the row writes it", () => {
    // The real rows (columns 2 and 5) of N-nitrosopiperidine and dimethyl sulfoxide.
    const nitroso = ["1-nitroso-piperidine|N-nitroso-piperidin|N-nitrosohexahydropyridine|N-nitrosopentamethyleneimine|N-nitrosopiperidine|NO-Pip|nitrosopiperidin|nitrosopiperidine",
      "N-Nitrosopiperidin|N-nitroso-piperidin|N-nitrosohexahydropyridine|N-nitrosopiperidine|nitrosopiperidin|nitrosopiperidine"] as const;
    const dmso = ["(CH3)2SO|(methanesulfinyl)methane|DMSO|Dimethyl sulfur oxide|Dimethyli sulfoxidum|Dimethylsulfoxid|Dimethylsulfoxyde|Domoso|Infiltrina|Rimso 50|Rimso-50|S(O)Me2|SQ-9453|Syntexan|dimethyl sulfoxide|dimethyl sulfur oxide|dimethyl sulphoxide|dimethyl(oxido)sulfur|dimethylsulfoxid|dimethylsulfoxyde|dimetil sulfoxido|methylsulfinylmethane|sulfinylbis(methane)",
      "Dimethyl sulfur oxide|Dimethylsulfoxid|dimethyl sulfoxide|dimethyl sulfur oxide|dimethyl sulphoxide|dimethylsulfoxid|methylsulfinylmethane"] as const;
    expect(foreignSpelling("N-nitroso-piperidin", new Set(["n-nitroso-piperidin", "n-nitrosopiperidine"]))).toBe(true);
    expect(foreignSpelling("dimethylsulfoxid", new Set(["dimethylsulfoxid", "dimethyl sulfoxide"]))).toBe(true);
    // The English spellings themselves are not set aside, whatever their separators.
    expect(foreignSpelling("N-nitrosopiperidine", new Set(["n-nitroso-piperidin", "n-nitrosopiperidine"]))).toBe(false);
    expect(foreignSpelling("dimethyl sulfoxide", new Set(["dimethylsulfoxid", "dimethyl sulfoxide"]))).toBe(false);
    expect(foreignSpelling("ethyl acetate", new Set(["ethyl acetate", "ethylacetate"]))).toBe(false);
    // The shortest English spelling left wins (N-nitrosopiperidine and nitrosopiperidine are both English), shown
    // with the row's own spaces: never the German "N-nitroso-piperidin" or "Dimethylsulfoxid".
    expect(chooseName(...nitroso)).toBe("Nitrosopiperidine");
    expect(chooseName(...dmso)).toBe("Dimethyl sulfoxide");
  });

  it("reads a racemate descriptor off a name, so acetoin is named Acetoin, without letting a brand through", () => {
    for (const [name, rest] of [["(RS)-acetoin", "acetoin"], ["(+/-)-benzoin", "benzoin"], ["(+-)-benzoin", "benzoin"], ["(±)-benzoin", "benzoin"],
      ["rac-lactic acid", "lactic acid"], ["DL-proline", "proline"], ["dl-proline", "proline"]]) {
      expect(withoutRacemate(name), name).toBe(rest);
    }
    // Only a leading, whole descriptor: per-centre ones, other prefixes and a bare descriptor are kept.
    for (const name of ["(2RS,3SR)-tartaric acid", "(R)-acetoin", "D-proline", "L-proline", "racemic acid", "DL-", "trace-x", "(RS)- acetoin"]) {
      expect(withoutRacemate(name), name).toBe(name);
    }
    // Acetoin's real row (columns 2 and 5): "Acetoin" and "3-Hydroxy-2-butanon" are capitalised (ineligible), so only
    // "(RS)-acetoin" offers it; before, "gamma-hydroxy-beta-oxobutane" was suggested.
    expect(chooseName("!beta-oxobutane|(+/-)-acetoin|(RS)-acetoin|1-hydroxyethyl methyl ketone|2,3-butanolone|2-butanol-3-one|2-hydroxy-3-butanone|2-hydroxy-3-oxobutane|3-hydroxybutanone|3-hydroxyl-2-butanone|acetoine|acetyl methyl carbinol|b-oxobutane|beta-oxobutane|gamma-hydroxy-beta-oxobutane",
      "(RS)-acetoin|3-Hydroxy-2-butanon|Acetoin|acetyl methyl carbinol|gamma-hydroxy-beta-oxobutane")).toBe("Acetoin");
    // Brand filtering is unchanged: a capitalised rest is ineligible, a marked one is refused, column 2 alone is no source.
    expect(chooseName("", "(RS)-Xanax")).toBeUndefined();
    expect(chooseName("!xanax", "rac-xanax")).toBeUndefined();
    expect(chooseName("!rac-xanax", "xanax")).toBeUndefined();
    expect(chooseName("(RS)-acetoin", "")).toBeUndefined();
  });

  it("ranks a one-word name other rows build on before a shorter one, only past a threshold", () => {
    const usage = new Map([["thiophene", WIDELY_USED], ["thiofuran", WIDELY_USED - 1]]);
    expect(chooseName("thiofuran|thiophene", "thiofuran|thiophene", usage)).toBe("Thiophene");
    expect(chooseName("thiofuran|thiophene", "thiofuran|thiophene", new Map([["thiophene", WIDELY_USED - 1]]))).toBe("Thiofuran");
    // Counted per other row, never for the row's own names, and only for one-word candidates.
    const counted = nameUsage([
      { nameColumn: "thiophene", opsinColumn: "thiophene|thiofuran" },
      { nameColumn: "2-methylthiophene|3-methylthiophene", opsinColumn: "2-methylthiophene" },
      { nameColumn: "", opsinColumn: "benzothiophene" },
      { nameColumn: "phosgene", opsinColumn: "carbonyl chloride|phosgene" },
      { nameColumn: "", opsinColumn: "cyclohexanecarbonyl chloride" }
    ]);
    expect(counted.get("thiophene")).toBe(2);
    expect(counted.get("thiofuran")).toBeUndefined();
    expect(counted.get("carbonyl chloride")).toBeUndefined();
  });

  it("never suggests a name marked as a brand or lookup preference, and needs OPSIN's provenance for any name", () => {
    // The marked lowercase brand: not from column 2, and not even when column 5 also holds it.
    expect(chooseName("!xanax", "")).toBeUndefined();
    expect(chooseName("!xanax|alprazolam", "")).toBeUndefined();
    expect(chooseName("!xanax", "xanax")).toBeUndefined();
    expect(chooseName("!Xanax|alprazolam", "xanax|alprazolam")).toBe("Alprazolam");
    // A marked chemical name is set aside the same way; the row keeps its other OPSIN names.
    expect(chooseName("!propane", "")).toBeUndefined();
    expect(chooseName("!oxobutane|butanone", "oxobutane|butanone")).toBe("Butanone");
    // Column 2 alone, marked or not, is never a source: nothing there verifies a chemical name.
    expect(chooseName("xanax|alprazolam", "")).toBeUndefined();
    expect(chooseName("acetone|propanone", "")).toBeUndefined();
  });
});

describe("the reviewed name overrides", () => {
  const rowOf = (inchiKey: string) => {
    const line = dictionaryText.split("\n").find(row => row.split("\t")[3] === inchiKey);
    expect(line, inchiKey).toBeDefined();
    const [smiles, nameColumn, , , opsinColumn] = line!.split("\t");
    return { smiles, nameColumn, opsinColumn };
  };

  it("holds exactly the seven reviewed entries, each keyed by an InChIKey", () => {
    expect(NAME_OVERRIDES.map(entry => [entry.name, entry.ranked])).toEqual([
      ["pipecolic acid", "Homoproline"],
      ["3-amino-5-methylhexanoic acid", "Beta-homoleucine"],
      ["N-nitrosopiperidine", "Nitrosopiperidine"],
      ["alloxan", "Alloxane"],
      ["dithianon", "Dithianone"],
      ["diethyl ether", "Ethoxyethane"],
      ["benzyl alcohol", "Benzenemethanol"]
    ]);
    for (const entry of NAME_OVERRIDES) expect(entry.inchiKey, entry.name).toMatch(/^[A-Z]{14}-[A-Z]{10}-[A-Z]$/);
    expect(new Set(NAME_OVERRIDES.map(entry => entry.inchiKey)).size).toBe(NAME_OVERRIDES.length);
  });

  it.each(NAME_OVERRIDES.map(entry => [entry.name, entry] as const))("%s: the ranking alone picks the worse name, the override the reviewed one", (_, entry) => {
    const { nameColumn, opsinColumn } = rowOf(entry.inchiKey);
    const usage = nameUsage(dictionaryText.split("\n").filter(Boolean).map(line => {
      const [, n, , , o] = line.split("\t");
      return { nameColumn: n, opsinColumn: o };
    }));
    expect(chooseName(nameColumn, opsinColumn, usage)).toBe(entry.ranked);
    const expected = /^[a-z]{2}/.test(entry.name) ? entry.name[0].toUpperCase() + entry.name.slice(1) : entry.name;
    expect(applyOverride(entry.inchiKey, nameColumn, opsinColumn, entry.ranked)).toBe(expected);
    // Every override passes the index's own filters.
    expect(eligibleName(entry.name), entry.name).toBe(true);
  });

  it("cannot introduce a brand, a non-English name or a name the row does not hold", () => {
    const brand = [{ inchiKey: "AAAAAAAAAAAAAA-BBBBBBBBBB-N", name: "xanax", ranked: "Alprazolam" }];
    // Marked `!` in the row (a brand or lookup preference), in either column's form.
    expect(() => applyOverride("AAAAAAAAAAAAAA-BBBBBBBBBB-N", "!xanax|alprazolam", "xanax|alprazolam", "Alprazolam", brand)).toThrow(/marked/);
    expect(() => applyOverride("AAAAAAAAAAAAAA-BBBBBBBBBB-N", "!Xanax|alprazolam", "xanax|alprazolam", "Alprazolam", brand)).toThrow(/marked/);
    // A capitalised trade name fails eligibleName, even when the row holds it.
    const capital = [{ inchiKey: "AAAAAAAAAAAAAA-BBBBBBBBBB-N", name: "Xanax", ranked: "Alprazolam" }];
    expect(() => applyOverride("AAAAAAAAAAAAAA-BBBBBBBBBB-N", "Xanax|alprazolam", "alprazolam", "Alprazolam", capital)).toThrow(/English-looking/);
    // A name the row does not hold is refused, whatever it is.
    expect(() => applyOverride("AAAAAAAAAAAAAA-BBBBBBBBBB-N", "alprazolam", "alprazolam", "Alprazolam", brand)).toThrow(/own names/);
    // The build itself refuses: the override stops the build rather than naming the compound "Xanax".
    expect(() => buildNameIndex("CC(C)=O\t!xanax|acetone\t\tAAAAAAAAAAAAAA-BBBBBBBBBB-N\tacetone|xanax", OCL, brand)).toThrow(/marked/);
    // A row with no override keeps its ranked name, and an override is matched by InChIKey, never by display text.
    expect(applyOverride("CCCCCCCCCCCCCC-DDDDDDDDDD-N", "!xanax", "xanax", undefined, brand)).toBeUndefined();
    const byText = [{ inchiKey: "AAAAAAAAAAAAAA-BBBBBBBBBB-N", name: "propanone", ranked: "Acetone" }];
    const { index: small, stats, unusedOverrides } = buildNameIndex("CC(C)=O\tacetone|propanone\t\tZZZZZZZZZZZZZZ-YYYYYYYYYY-N\tacetone|propanone", OCL, byText);
    expect(small.entries[nameKeyOf("CC(C)=O")!]).toBe("Acetone");
    expect(stats.overridden).toBe(0);
    expect(unusedOverrides).toEqual(["AAAAAAAAAAAAAA-BBBBBBBBBB-N"]);
  });

  it("needs column 5's provenance and the ranking's spelling check: an unmarked brand and a flagged spelling are refused", () => {
    const key = "AAAAAAAAAAAAAA-BBBBBBBBBB-N";
    // An unmarked lowercase brand from column 2 alone: eligible, the row's own name, not marked, but no provenance.
    const xanax = [{ inchiKey: key, name: "xanax", ranked: "Alprazolam" }];
    expect(() => applyOverride(key, "xanax|alprazolam", "alprazolam", "Alprazolam", xanax)).toThrow(/column 5/);
    expect(() => buildNameIndex(`Cc1nnc2n1-c1ccc(Cl)cc1C(c1ccccc1)=NC2\txanax|alprazolam\t\t${key}\talprazolam`, OCL, xanax)).toThrow(/xanax.*column 5/);
    // A flagged non-English spelling beside the English one, both in column 5.
    const pyrrol = [{ inchiKey: key, name: "pyrrol", ranked: "Pyrrole" }];
    expect(() => applyOverride(key, "pyrrol|pyrrole", "pyrrol|pyrrole", "Pyrrole", pyrrol)).toThrow(/non-English spelling/);
    expect(() => buildNameIndex(`c1cc[nH]c1\tpyrrole\t\t${key}\tpyrrol|pyrrole`, OCL, pyrrol)).toThrow(/pyrrol.*non-English spelling/);
    // A recorded exception waives exactly the check it names, and only with a reason and names to resolve.
    const waived = (waives: string, extra: Record<string, unknown> = {}) =>
      [{ inchiKey: key, name: "pyrrol", ranked: "Pyrrole", exception: { waives, reason: "test", resolvedBy: ["pyrrol"], ...extra } }];
    expect(applyOverride(key, "pyrrol|pyrrole", "pyrrol|pyrrole", "Pyrrole", waived("spelling"))).toBe("Pyrrol");
    expect(() => applyOverride(key, "pyrrol|pyrrole", "pyrrol|pyrrole", "Pyrrole", waived("provenance"))).toThrow(/stale exception/);
    expect(() => applyOverride(key, "pyrrol|pyrrole", "pyrrol|pyrrole", "Pyrrole", waived("spelling", { reason: " " }))).toThrow(/without a reason/);
    expect(() => applyOverride(key, "pyrrol|pyrrole", "pyrrol|pyrrole", "Pyrrole", waived("spelling", { resolvedBy: [] }))).toThrow(/names to resolve/);
    expect(() => applyOverride(key, "pyrrol|pyrrole", "pyrrol|pyrrole", "Pyrrole", waived("brand"))).toThrow(/unknown exception/);
    // A spelling waiver does not waive provenance, and no exception waives the `!` mark.
    expect(() => applyOverride(key, "pyrrol|pyrrole", "pyrrole", "Pyrrole", waived("spelling"))).toThrow(/column 5/);
    expect(() => applyOverride(key, "!xanax|alprazolam", "alprazolam", "Alprazolam",
      [{ inchiKey: key, name: "xanax", ranked: "Alprazolam", exception: { waives: "provenance", reason: "test", resolvedBy: ["xanax"] } }])).toThrow(/marked/);
    expect(() => applyOverride(key, "xanax|alprazolam", "xanax|alprazolam", "Alprazolam",
      [{ inchiKey: key, name: "xanax", ranked: "Alprazolam", exception: { waives: "provenance", reason: "test", resolvedBy: ["xanax"] } }])).toThrow(/stale exception/);
  });

  it("records every exception with a reason, and the dictionary's name->structure lookup confirms its names", async () => {
    const lookup = createNameDictionary(async () => dictionaryText);
    const excepted = NAME_OVERRIDES.filter(entry => "exception" in entry && entry.exception);
    expect(excepted.map(entry => [entry.name, entry.exception!.waives])).toEqual([
      ["pipecolic acid", "provenance"], ["alloxan", "spelling"], ["dithianon", "spelling"]
    ]);
    for (const entry of excepted) {
      const { smiles } = rowOf(entry.inchiKey);
      const idcode = OCL.Molecule.fromSmiles(smiles).getIDCode();
      expect(entry.exception!.reason.length, entry.name).toBeGreaterThan(40);
      for (const name of entry.exception!.resolvedBy) {
        const match = await lookup(name);
        expect(match, name).toBeDefined();
        expect(OCL.Molecule.fromSmiles(match!.smiles).getIDCode(), name).toBe(idcode);
      }
      // The override itself never resolves to another structure.
      const own = await lookup(entry.name);
      if (own) expect(OCL.Molecule.fromSmiles(own.smiles).getIDCode(), entry.name).toBe(idcode);
    }
  }, 60_000);

  it("stops the build when an override's row is read but its name is missing from the final index", () => {
    const key = "AAAAAAAAAAAAAA-BBBBBBBBBB-N";
    const trimethylene = [{ inchiKey: key, name: "trimethylene", ranked: "Cyclopropane" }];
    // An unreadable row: OpenChemLib cannot parse the SMILES, so no ID code carries the override.
    expect(() => buildNameIndex(`C1CC\t\t\t${key}\tcyclopropane|trimethylene`, OCL, trimethylene))
      .toThrow(/missing from the final index: "trimethylene" \(AAAAAAAAAAAAAA-BBBBBBBBBB-N\): its row's SMILES "C1CC" is unreadable/);
    // A conflicting row: another row of the same structure names it otherwise, so the ID code is left unnamed.
    const ethyl = [{ inchiKey: key, name: "ethyl alcohol", ranked: "Ethanol" }];
    expect(() => buildNameIndex([`CCO\t\t\t${key}\tethanol|ethyl alcohol`, "OCC\t\t\t\tethanol"].join("\n"), OCL, ethyl))
      .toThrow(/"ethyl alcohol" \(AAAAAAAAAAAAAA-BBBBBBBBBB-N\): its ID code is ambiguous/);
    // Rows the index skips, of several parts or stating a configuration, and a row too long to read.
    expect(() => buildNameIndex(`C1CC1.O\t\t\t${key}\tcyclopropane|trimethylene`, OCL, trimethylene)).toThrow(/several parts/);
    expect(() => buildNameIndex(`C[C@H]1CC1\t\t\t${key}\tcyclopropane|trimethylene`, OCL, trimethylene)).toThrow(/states a configuration/);
    expect(() => buildNameIndex(`${"C".repeat(401)}\t\t\t${key}\tcyclopropane|trimethylene`, OCL, trimethylene)).toThrow(/missing or too long/);
    // The same rows build when the override is present at its ID code; another row agreeing on the name is no conflict.
    const { index: ok, stats } = buildNameIndex([`CCO\t\t\t${key}\tethanol|ethyl alcohol`, "OCC\t\t\t\tethyl alcohol"].join("\n"), OCL, ethyl);
    expect(ok.entries[nameKeyOf("CCO")!]).toBe("Ethyl alcohol");
    expect(stats.overridden).toBe(1);
  });
});

describe("the index of the real dictionary", () => {
  let index: { format: string; entries: Record<string, string> };
  let stats: Record<string, number>;
  beforeAll(() => {
    ({ index, stats } = buildNameIndex(dictionaryText, OCL));
  }, 180_000);

  it("names the plan's teaching molecules, and nothing for a stated configuration", async () => {
    expect(index.format).toBe(NAME_INDEX_FORMAT);
    expect(NAME_INDEX_FORMAT).toBe(LOOKUP_FORMAT);
    // Only column-5 names (OPSIN's provenance), none marked `!`: 6,854 on the 2026-11-09 snapshot.
    expect(stats.named).toBeGreaterThan(6_500);
    const name = (smiles: string) => index.entries[nameKeyOf(smiles)!];
    expect(name("CC(C)=O")).toBe("Acetone");
    expect(name("CCC(C)=O")).toBe("Butanone");
    expect(name("Cc1ccccc1")).toBe("Toluene");
    expect(name("CC(=O)c1ccccc1")).toBe("Acetophenone");
    expect(name("C=CC#N")).toBe("Acrylonitrile");
    expect(name("[O-][N+](=O)c1ccccc1")).toBe("Nitrobenzene");
    expect(name("O=C1CCCCC1")).toBe("Cyclohexanone");
    expect(name("CC1CCCCC1")).toBe("Methylcyclohexane");
    expect(name("CCOC(C)=O")).toBe("Ethyl acetate");
    // The common English name, not a class name, a German spelling or an abbreviated prefix.
    expect(name("c1cc[nH]c1")).toBe("Pyrrole");
    expect(name("c1ccc2ccccc2c1")).toBe("Naphthalene");
    expect(name("CC(C)O")).toBe("Isopropanol");
    expect(name("c1ccncc1")).toBe("Pyridine");
    expect(name("c1ccc2[nH]ccc2c1")).toBe("Indole");
    expect(name("c1ccc2ncccc2c1")).toBe("Quinoline");
    expect(name("c1ccsc1")).toBe("Thiophene");
    expect(name("C=Cc1ccccc1")).toBe("Styrene");
    expect(name("CO")).toBe("Methanol");
    expect(name("CC=O")).toBe("Acetaldehyde");
    expect(name("CCC(=O)O")).toBe("Propanoic acid");
    expect(name("c1cncnc1")).toBe("Pyrimidine");
    expect(name("Oc1ccccc1")).toBe("Phenol");
    expect(name("O")).toBe("Water");
    expect(name("ClC(Cl)=O")).toBe("Phosgene");
    // A racemate descriptor read off, and spellings compared without separators.
    expect(name("CC(O)C(C)=O")).toBe("Acetoin");
    expect(name("CS(C)=O")).toBe("Dimethyl sulfoxide");
    expect(name("O=NN1CCCCC1")).toBe("N-nitrosopiperidine"); // by override; the ranking alone picks "Nitrosopiperidine"
    expect(name("CSCCC(N)C(=O)O")).toBe("Methionine");
    // Alprazolam's row has no OPSIN-provenance name: no suggestion, and never the brand.
    expect(name("Cc1nnc2n1-c1ccc(Cl)cc1C(c1ccccc1)=NC2")).toBeUndefined();
    expect(Object.values(index.entries)).not.toContain("Xanax");
    // Stereo-sensitive: an unspecified 2-butanol is named, a configured one is not.
    expect(name("CC(O)CC")).toBe("2-butanol");
    expect(name("C[C@H](O)CC")).toBeUndefined();
  });

  it("applies every reviewed override, and only those change the ranked index", () => {
    expect(stats.overridden).toBe(NAME_OVERRIDES.length);
    const name = (smiles: string) => index.entries[nameKeyOf(smiles)!];
    expect(name("OC(=O)C1CCCCN1")).toBe("Pipecolic acid");
    expect(name("CC(C)CC(N)CC(=O)O")).toBe("3-amino-5-methylhexanoic acid");
    expect(name("O=NN1CCCCC1")).toBe("N-nitrosopiperidine");
    expect(name("O=C1NC(=O)C(=O)C(=O)N1")).toBe("Alloxan");
    expect(name("N#CC1=C(C#N)SC2=C(S1)C(=O)c1ccccc1C2=O")).toBe("Dithianon");
    expect(name("CCOCC")).toBe("Diethyl ether");
    expect(name("OCc1ccccc1")).toBe("Benzyl alcohol");
    const unchanged = buildNameIndex(dictionaryText, OCL, []);
    expect(unchanged.stats.overridden).toBe(0);
    const changed = Object.keys(index.entries).filter(key => index.entries[key] !== unchanged.index.entries[key]);
    expect(changed.map(key => unchanged.index.entries[key]).sort()).toEqual(NAME_OVERRIDES.map(entry => entry.ranked).sort());
    expect(Object.keys(unchanged.index.entries)).toEqual(Object.keys(index.entries));
  }, 180_000);

  it("gives no name to an ID code two rows share with different names", () => {
    const rows = ["CCO\t\t\t\tethanol", "OCC\t\t\t\tethyl alcohol", "CCC\t\t\t\tpropane", "C(C)C\tpropane\t\t\t", "C/C=C/C\t\t\t\ttrans-2-butene", "CC.O\t\t\t\tsomething", "CC(C)C\t!isobutane\t\t\tisobutane"].join("\n");
    const { index: small, stats: counts } = buildNameIndex(rows, OCL);
    expect(small.entries[nameKeyOf("CCO")!]).toBeUndefined();
    expect(small.entries[nameKeyOf("CCC")!]).toBe("Propane");
    expect(Object.keys(small.entries)).toHaveLength(1);
    expect(small.entries[nameKeyOf("CC(C)C")!]).toBeUndefined();
    expect(counts).toMatchObject({ ambiguous: 1, skippedStereo: 1, skippedParts: 1, skippedNoName: 2 });
  });

  it("is deterministic: the same index whatever the row order", () => {
    const sample = dictionaryText.split("\n").filter((_, row) => row % 20 === 0);
    const forward = JSON.stringify(buildNameIndex(sample.join("\n"), OCL).index);
    const backward = JSON.stringify(buildNameIndex([...sample].reverse().join("\n"), OCL).index);
    expect(backward).toBe(forward);
  }, 60_000);

  it("feeds the builder's lookup: Mark's names first, then the index, and a miss stays empty", async () => {
    let loads = 0;
    const lookup = createNameLookup(async () => {
      loads++;
      return JSON.stringify(index);
    });
    expect(await lookup.lookup("CCOC(C)=O")).toBe("Ethyl Acetate");
    expect(loads).toBe(0);
    expect(await lookup.lookup("CC(C)=O")).toBe("Acetone");
    // Mark's name for isopropanol comes before the index's own (Isopropanol, asserted on the index above).
    expect(index.entries[nameKeyOf("CC(C)O")!]).toBe("Isopropanol");
    expect(await lookup.lookup("CC(C)O")).toBe("2-Propanol");
    expect(await lookup.lookup("OCC(Br)(I)C(F)(Cl)CN")).toBeUndefined();
    expect(await lookup.lookup("C[C@H](O)CC")).toBeUndefined();
    expect(loads).toBe(1);
  });
});

describe("the build step", () => {
  let dir: string;
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), "name-index-"));
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it("writes the index where it is told, from the dictionary it is given", () => {
    const dictionary = join(dir, "dictionary.tsv.gz");
    writeFileSync(dictionary, gzipSync("CC(C)=O\tacetone|propanone\t67-64-1\tKEY\tacetone\n"));
    const out = join(dir, "builder", "name-index.json");
    main(["--out", out, "--dictionary", dictionary]);
    const written = JSON.parse(readFileSync(out, "utf8"));
    expect(written).toEqual({ format: NAME_INDEX_FORMAT, entries: { [nameKeyOf("CC(C)=O")!]: "Acetone" } });
    expect(() => main([])).toThrow(/usage/);
  });
});
