import * as OCL from "openchemlib";
import { describe, expect, it } from "vitest";

import { enantiomerNeutralStructure } from "../application/enantiomers";
import {
  hashOclIdCode, hashRacemicIdCode, matchesHashes, oclIdCode, oclMirrorIdCode, oclStereoFreeIdCode, racemicAnswerIdCode,
  type StructureSource
} from "../puzzles/identity";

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

describe("answer identity: a drawing or its mirror image", () => {
  const identity = (value: string) => ({ oclIdCode: oclIdCode(smilesOf(value)), oclMirrorIdCode: oclMirrorIdCode(smilesOf(value)) });
  const salt = "s";
  async function answer(value: string) {
    const source = smilesOf(value);
    const racemic = racemicAnswerIdCode(source);
    return {
      ocl: await hashOclIdCode(salt, oclIdCode(source)),
      ...(racemic === undefined ? {} : { racemic: await hashRacemicIdCode(salt, racemic) })
    };
  }
  const solves = async (answerValue: string, drawn: string) => matchesHashes(salt, await answer(answerValue), identity(drawn));

  it("mirrors a molfile drawn with wedges, including a wedge to an explicit hydrogen", () => {
    expect(oclMirrorIdCode(molfile("CC[C@H](C)O", 2))).toBe(oclIdCode(smilesOf("CC[C@@H](C)O")));
    const explicit = OCL.Molecule.fromSmiles("CC[C@H](C)O");
    explicit.addImplicitHydrogens();
    explicit.inventCoordinates();
    explicit.setStereoBondsFromParity();
    const source = { format: "molfile-v2000", value: explicit.toMolfile() } as const;
    expect(oclIdCode(source)).toBe(oclIdCode(smilesOf("CC[C@H](C)O")));
    expect(oclMirrorIdCode(source)).toBe(oclIdCode(smilesOf("CC[C@@H](C)O")));
  });

  it("solves a racemic ring answer with either side-chain configuration, never with the other ring diastereomer", async () => {
    const cisAnswer = "CC(O)[C@H]1CC[C@H](C)CC1";
    const transAnswer = "CC(O)[C@H]1CC[C@@H](C)CC1";
    for (const drawn of [cisAnswer, "C[C@@H](O)[C@H]1CC[C@H](C)CC1", "C[C@H](O)[C@H]1CC[C@H](C)CC1"]) {
      expect(await solves(cisAnswer, drawn), drawn).toBe(true);
      expect(await solves(transAnswer, drawn), drawn).toBe(false);
    }
    for (const drawn of [transAnswer, "C[C@@H](O)[C@H]1CC[C@@H](C)CC1", "C[C@H](O)[C@H]1CC[C@@H](C)CC1"]) {
      expect(await solves(transAnswer, drawn), drawn).toBe(true);
      expect(await solves(cisAnswer, drawn), drawn).toBe(false);
    }
    // A fully specified answer: its enantiomer solves it, its ring diastereomer does not.
    expect(await solves("C[C@@H](O)[C@H]1CC[C@H](C)CC1", "C[C@H](O)[C@H]1CC[C@H](C)CC1")).toBe(true);
    expect(await solves("C[C@@H](O)[C@H]1CC[C@H](C)CC1", "C[C@@H](O)[C@H]1CC[C@@H](C)CC1")).toBe(false);
  });

  it("keeps cis and trans double bonds apart", async () => {
    expect(await solves("C/C=C/C", "C/C=C/C")).toBe(true);
    expect(await solves("C/C=C/C", "C/C=C\\C")).toBe(false);
    expect(await solves("C/C=C\\C", "C/C=C/C")).toBe(false);
    expect(await solves("C/C=C/[C@H](C)O", "C/C=C/[C@@H](C)O")).toBe(true);
    expect(await solves("C/C=C/[C@H](C)O", "C/C=C\\[C@@H](C)O")).toBe(false);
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

  it("leaves achiral answers exactly as strict as before", async () => {
    for (const value of ["CCO", "CC(=O)C", "c1ccccc1", "C/C=C/C"]) {
      expect(oclMirrorIdCode(smilesOf(value))).toBe(oclIdCode(smilesOf(value)));
      expect(racemicAnswerIdCode(smilesOf(value))).toBeUndefined();
    }
  });
});
