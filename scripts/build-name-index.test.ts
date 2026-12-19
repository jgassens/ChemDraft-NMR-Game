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
import { buildNameIndex, chooseName, eligibleName, loadOpenChemLib, main, NAME_INDEX_FORMAT } from "./build-name-index.mjs";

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

describe("the index of the real dictionary", () => {
  let index: { format: string; entries: Record<string, string> };
  let stats: Record<string, number>;
  beforeAll(() => {
    ({ index, stats } = buildNameIndex(dictionaryText, OCL));
  }, 180_000);

  it("names the plan's teaching molecules, and nothing for a stated configuration", async () => {
    expect(index.format).toBe(NAME_INDEX_FORMAT);
    expect(NAME_INDEX_FORMAT).toBe(LOOKUP_FORMAT);
    // Only column-5 names (OPSIN's provenance), none marked `!`: 6,799 on the 2026-11-09 snapshot.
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
    // Stereo-sensitive: an unspecified 2-butanol is named, a configured one is not.
    expect(name("CC(O)CC")).toBe("2-butanol");
    expect(name("C[C@H](O)CC")).toBeUndefined();
  });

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
