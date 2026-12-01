import * as OCL from "openchemlib";
import { describe, expect, it } from "vitest";

import { enantiomerNeutralStructure } from "../application/enantiomers";
import { hashOclIdCode, hashPredictionInput, matchesHashes, oclIdCode, predictionInputIdCode, type StructureSource } from "../puzzles/identity";
import { heavyIdCode, mirrorMolecule, parseStructure } from "../puzzles/stereo";

/** The ID code with every stereo feature removed (constitution only). */
function oclStereoFreeIdCode(source: StructureSource): string {
  const molecule = parseStructure(source);
  molecule.stripStereoInformation();
  return heavyIdCode(molecule);
}

function molfile(smiles: string, version: 2 | 3): StructureSource {
  const molecule = OCL.Molecule.fromSmiles(smiles);
  molecule.inventCoordinates();
  return version === 2
    ? { format: "molfile-v2000", value: molecule.toMolfile() }
    : { format: "molfile-v3000", value: molecule.toMolfileV3() };
}

const atomicNumbers = (source: StructureSource) => {
  const molecule = source.format === "smiles" ? OCL.Molecule.fromSmiles(source.value) : OCL.Molecule.fromMolfile(source.value);
  return Array.from({ length: molecule.getAllAtoms() }, (_, atom) => molecule.getAtomicNo(atom));
};

describe("enantiomer-neutral prediction input: a lone stereocentre", () => {
  it.each([
    ["SMILES (R)", { format: "smiles", value: "CC[C@@H](C)O" } as StructureSource],
    ["SMILES (S)", { format: "smiles", value: "CC[C@H](C)O" } as StructureSource],
    ["V2000 wedge", molfile("CC[C@H](C)O", 2)],
    ["V3000 wedge", molfile("CC[C@@H](C)O", 3)]
  ])("leaves a lone stereocentre unspecified in %s, keeping the atom order", (_name, source) => {
    const neutral = enantiomerNeutralStructure(source);
    expect(neutral).not.toBe(source);
    expect(neutral.format).toBe(source.format);
    expect(oclIdCode(neutral)).toBe(oclIdCode({ format: "smiles", value: "CCC(C)O" }));
    expect(oclStereoFreeIdCode(neutral)).toBe(oclStereoFreeIdCode(source));
    expect(atomicNumbers(neutral)).toEqual(atomicNumbers(source));
  });

  it.each([
    ["no stereocentre", "CCO"],
    ["an undrawn stereocentre", "CCC(C)O"],
    ["two stereocentres (meso: its own mirror image)", "C[C@H](O)[C@@H](C)O"],
    ["a stereocentre and a stereo double bond (the smaller ID code of the pair)", "C/C=C/[C@H](C)O"],
    ["one stereocentre drawn and ring cis/trans drawn (already the smaller of the pair)", "C[C@H](O)[C@H]1CC[C@H](C)CC1"],
    ["one stereocentre undrawn and ring cis/trans drawn", "CC(O)[C@H]1CC[C@H](C)CC1"]
  ])("keeps the structure as drawn with %s", (_name, value) => {
    const source = { format: "smiles", value } as StructureSource;
    expect(enantiomerNeutralStructure(source)).toBe(source);
  });
});

const smilesOf = (value: string): StructureSource => ({ format: "smiles", value });
const formats = (value: string): [string, StructureSource][] => [
  ["SMILES", smilesOf(value)], ["V2000", molfile(value, 2)], ["V3000", molfile(value, 3)]
];

describe("mirror-image prediction input", () => {
  it.each([
    ["cis ring, (R) side chain", "C[C@@H](O)[C@H]1CC[C@H](C)CC1", "C[C@H](O)[C@H]1CC[C@H](C)CC1"],
    ["trans ring, (R) side chain", "C[C@@H](O)[C@H]1CC[C@@H](C)CC1", "C[C@H](O)[C@H]1CC[C@@H](C)CC1"],
    ["(R,R)/(S,S)-2,3-butanediol", "C[C@H](O)[C@H](C)O", "C[C@@H](O)[C@@H](C)O"],
    ["an E double bond and a stereocentre", "C/C=C/[C@H](C)O", "C/C=C/[C@@H](C)O"]
  ])("predicts both enantiomers of %s as one structure, keeping the atom order", (_name, first, second) => {
    for (const [format, source] of formats(first)) {
      const [, other] = formats(second).find(([name]) => name === format)!;
      const a = enantiomerNeutralStructure(source);
      const b = enantiomerNeutralStructure(other);
      expect(oclIdCode(a), format).toBe(oclIdCode(b));
      expect([oclIdCode(source), oclIdCode(other)], format).toContain(oclIdCode(a));
      expect(a.format).toBe(source.format);
      expect(atomicNumbers(a)).toEqual(atomicNumbers(source));
      expect(atomicNumbers(b)).toEqual(atomicNumbers(other));
    }
  });

  it("never drops ring relative configuration: cis and trans stay different structures", () => {
    for (const [format, cis] of formats("CC(O)[C@H]1CC[C@H](C)CC1")) {
      const [, trans] = formats("CC(O)[C@H]1CC[C@@H](C)CC1").find(([name]) => name === format)!;
      expect(oclIdCode(enantiomerNeutralStructure(cis)), format).toBe(oclIdCode(cis));
      expect(oclIdCode(enantiomerNeutralStructure(trans)), format).toBe(oclIdCode(trans));
      expect(oclIdCode(cis)).not.toBe(oclIdCode(trans));
    }
    const cisR = enantiomerNeutralStructure(smilesOf("C[C@@H](O)[C@H]1CC[C@H](C)CC1"));
    const transR = enantiomerNeutralStructure(smilesOf("C[C@@H](O)[C@H]1CC[C@@H](C)CC1"));
    expect(oclIdCode(cisR)).not.toBe(oclIdCode(transR));
    expect(oclStereoFreeIdCode(cisR)).toBe(oclStereoFreeIdCode(transR));
  });

  it("keeps meso-2,3-butanediol meso and E/Z unchanged", () => {
    const meso = smilesOf("C[C@H](O)[C@@H](C)O");
    expect(enantiomerNeutralStructure(meso)).toBe(meso);
    expect(oclIdCode(enantiomerNeutralStructure(smilesOf("C[C@H](O)[C@H](C)O")))).not.toBe(oclIdCode(meso));
    const z = smilesOf("C/C=C\\[C@@H](C)O");
    expect(oclIdCode(enantiomerNeutralStructure(z))).not.toBe(oclIdCode(enantiomerNeutralStructure(smilesOf("C/C=C/[C@@H](C)O"))));
  });
});

/**
 * 2,3-butanediol drawn with both OH wedged, C1-C2-C3 collinear: OpenChemLib reads it as meso, and its
 * reflection inverts only C3, so a naive mirror would read as dl.
 */
const COLLINEAR_BUTANEDIOL: StructureSource = {
  format: "molfile-v2000",
  value: [
    "", "  test", "",
    "  6  5  0  0  0  0  0  0  0  0999 V2000",
    "    0.0000    0.0000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0",
    "    1.5000    0.0000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0",
    "    3.0000    0.0000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0",
    "    3.7500   -1.3000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0",
    "    1.5000    1.5000    0.0000 O   0  0  0  0  0  0  0  0  0  0  0  0",
    "    3.7500    1.3000    0.0000 O   0  0  0  0  0  0  0  0  0  0  0  0",
    "  1  2  1  0", "  2  3  1  0", "  3  4  1  0", "  2  5  1  6", "  3  6  1  6",
    "M  END", ""
  ].join("\n")
};

describe("mirror images are used only when every configured element verifiably inverts", () => {
  it("mirrors a molfile drawn with wedges, including a wedge to an explicit hydrogen", () => {
    expect(heavyIdCode(mirrorMolecule(parseStructure(molfile("CC[C@H](C)O", 2)))!)).toBe(oclIdCode(smilesOf("CC[C@@H](C)O")));
    const explicit = OCL.Molecule.fromSmiles("CC[C@H](C)O");
    explicit.addImplicitHydrogens();
    explicit.inventCoordinates();
    explicit.setStereoBondsFromParity();
    const source = { format: "molfile-v2000", value: explicit.toMolfile() } as const;
    expect(oclIdCode(source)).toBe(oclIdCode(smilesOf("CC[C@H](C)O")));
    expect(heavyIdCode(mirrorMolecule(parseStructure(source))!)).toBe(oclIdCode(smilesOf("CC[C@@H](C)O")));
  });

  it("rejects the mirror of a wedged 2,3-butanediol whose reflection inverts only one centre", () => {
    const molecule = parseStructure(COLLINEAR_BUTANEDIOL);
    expect(oclIdCode(COLLINEAR_BUTANEDIOL)).toBe(oclIdCode(smilesOf("C[C@H](O)[C@@H](C)O"))); // read as meso
    // The naive reflection reads as dl; it is not used.
    const naive = molecule.getCompactCopy();
    for (let atom = 0; atom < naive.getAllAtoms(); atom++) naive.setAtomX(atom, -naive.getAtomX(atom));
    naive.invalidateHelperArrays(OCL.Molecule.cHelperAll);
    expect(heavyIdCode(naive)).not.toBe(oclIdCode(COLLINEAR_BUTANEDIOL));
    expect(mirrorMolecule(molecule)).toBeUndefined();
    expect(enantiomerNeutralStructure(COLLINEAR_BUTANEDIOL)).toBe(COLLINEAR_BUTANEDIOL);
  });

  it("keeps E/Z and never mirrors a drawing with an enhanced stereo group", () => {
    const e = parseStructure(molfile("C/C=C/[C@H](C)O", 2));
    expect(heavyIdCode(mirrorMolecule(e)!)).toBe(oclIdCode(smilesOf("C/C=C/[C@@H](C)O")));
    // (S,S)-2,3-butanediol is predicted as its mirror image; with a centre in an AND group it is left as drawn.
    const plain = molfile("C[C@@H](O)[C@@H](C)O", 3);
    expect(enantiomerNeutralStructure(plain)).not.toBe(plain);
    const molecule = parseStructure(plain);
    molecule.setAtomESR(1, OCL.Molecule.cESRTypeAnd, 0);
    const grouped: StructureSource = { format: "molfile-v3000", value: molecule.toMolfileV3() };
    expect(grouped.value).toMatch(/MDLV30\/STERAC1/);
    expect(enantiomerNeutralStructure(grouped)).toBe(grouped);
  });
});

describe("answer identity, current rules: the prediction input", () => {
  const salt = "s";
  const answer = async (source: StructureSource) => ({ predictionInput: await hashPredictionInput(salt, predictionInputIdCode(source)!) });
  const solvesSource = async (answerSource: StructureSource, drawn: StructureSource) =>
    matchesHashes(salt, await answer(answerSource), { predictionInputIdCode: predictionInputIdCode(drawn) });
  const solves = (answerValue: string, drawn: string) => solvesSource(smilesOf(answerValue), smilesOf(drawn));

  it("solves a lone stereocentre with either enantiomer or no wedges, whichever was the answer", async () => {
    for (const answerValue of ["CCC(C)O", "CC[C@H](C)O", "CC[C@@H](C)O"]) {
      for (const drawn of ["CCC(C)O", "CC[C@H](C)O", "CC[C@@H](C)O"]) expect(await solves(answerValue, drawn), `${answerValue} ${drawn}`).toBe(true);
      expect(await solves(answerValue, "CCCCO")).toBe(false);
    }
  });

  it("never solves with a drawing whose prediction input differs: a fixed E/Z bond and a stereocentre", async () => {
    expect(await solves("C/C=C/C(C)O", "C/C=C/C(C)O")).toBe(true);
    expect(await solves("C/C=C/C(C)O", "C/C=C/[C@@H](C)O")).toBe(false);
    expect(await solves("C/C=C/[C@@H](C)O", "C/C=C/C(C)O")).toBe(false);
    expect(await solves("C/C=C/[C@H](C)O", "C/C=C/[C@@H](C)O")).toBe(true); // the verified mirror image
    expect(await solves("C/C=C/[C@H](C)O", "C/C=C\\[C@@H](C)O")).toBe(false);
    expect(predictionInputIdCode(smilesOf("C/C=C/C(C)O"))).not.toBe(predictionInputIdCode(smilesOf("C/C=C/[C@@H](C)O")));
  });

  it("with ring relative configuration accepts only the exact drawing or its mirror image", async () => {
    const cisAnswer = "CC(O)[C@H]1CC[C@H](C)CC1";
    const transAnswer = "CC(O)[C@H]1CC[C@@H](C)CC1";
    expect(await solves(cisAnswer, cisAnswer)).toBe(true);
    expect(await solves(cisAnswer, transAnswer)).toBe(false);
    for (const drawn of ["C[C@@H](O)[C@H]1CC[C@H](C)CC1", "C[C@H](O)[C@H]1CC[C@H](C)CC1"]) {
      expect(await solves(cisAnswer, drawn), drawn).toBe(false); // configuration drawn where the answer had none
      expect(await solves(transAnswer, drawn), drawn).toBe(false);
    }
    expect(await solves("C[C@@H](O)[C@H]1CC[C@H](C)CC1", "C[C@H](O)[C@H]1CC[C@H](C)CC1")).toBe(true);
    expect(await solves("C[C@@H](O)[C@H]1CC[C@H](C)CC1", "C[C@@H](O)[C@H]1CC[C@@H](C)CC1")).toBe(false);
  });

  it("keeps cis and trans double bonds apart", async () => {
    expect(await solves("C/C=C/C", "C/C=C/C")).toBe(true);
    expect(await solves("C/C=C/C", "C/C=C\\C")).toBe(false);
    expect(await solves("C/C=C\\C", "C/C=C/C")).toBe(false);
  });

  it("tells meso-2,3-butanediol from its dl isomer when wedged", async () => {
    const meso = "C[C@H](O)[C@@H](C)O";
    const rr = "C[C@H](O)[C@H](C)O";
    const ss = "C[C@@H](O)[C@@H](C)O";
    expect(await solves(meso, meso)).toBe(true);
    expect(await solves(meso, rr)).toBe(false);
    expect(await solves(meso, ss)).toBe(false);
    expect(await solves(rr, ss)).toBe(true);
    expect(await solves(rr, meso)).toBe(false);
    expect(await solves(ss, meso)).toBe(false);
  });

  it("solves only the configuration OpenChemLib reads from a degenerate drawing, never its partial mirror", async () => {
    for (const [answerValue, expected] of [["C[C@H](O)[C@@H](C)O", true], ["C[C@H](O)[C@H](C)O", false], ["C[C@@H](O)[C@@H](C)O", false]] as const) {
      expect(await solvesSource(smilesOf(answerValue), COLLINEAR_BUTANEDIOL), answerValue).toBe(expected);
    }
  });

  it("reads a CRLF molfile like an LF one", async () => {
    for (const [version, value] of [[2, "C/C=C/[C@@H](C)O"], [2, "C/C=C/[C@H](C)O"], [3, "C/C=C/[C@@H](C)O"], [3, "C/C=C/[C@H](C)O"]] as const) {
      const lf = molfile(value, version);
      const crlf = { ...lf, value: lf.value.replace(/\n/g, "\r\n") };
      expect(predictionInputIdCode(crlf)).toBe(predictionInputIdCode(lf));
      expect(enantiomerNeutralStructure(crlf).value).toBe(enantiomerNeutralStructure(lf).value);
      const lone = molfile("CC[C@H](C)O", version);
      const loneCrlf = { ...lone, value: lone.value.replace(/\n/g, "\r\n") };
      expect(oclIdCode(enantiomerNeutralStructure(loneCrlf))).toBe(oclIdCode(smilesOf("CCC(C)O")));
      expect(await solvesSource(smilesOf("CCC(C)O"), loneCrlf)).toBe(true);
    }
  });
});

describe("answer identity, codes without the rules marker", () => {
  const salt = "s";
  const solves = async (answerValue: string, drawn: string) =>
    matchesHashes(salt, { ocl: await hashOclIdCode(salt, oclIdCode(smilesOf(answerValue))) }, { oclIdCode: oclIdCode(smilesOf(drawn)) });

  it("matches only the exact drawn stereoisomer (the drawing is predicted as drawn)", async () => {
    expect(await solves("CC[C@H](C)O", "CC[C@H](C)O")).toBe(true);
    expect(await solves("CC[C@H](C)O", "CC[C@@H](C)O")).toBe(false);
    expect(await solves("CCO", "CCO")).toBe(true);
    expect(await solves("C/C=C/C", "C/C=C\\C")).toBe(false);
  });
});
