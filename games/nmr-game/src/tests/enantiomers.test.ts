import * as OCL from "openchemlib";
import { describe, expect, it } from "vitest";

import { enantiomerNeutralStructure } from "../application/enantiomers";
import { oclIdCode, oclStereoFreeIdCode, type StructureSource } from "../puzzles/identity";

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

describe("enantiomer-neutral prediction input", () => {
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
    ["two stereocentres (diastereomers differ)", "C[C@H](O)[C@@H](C)O"],
    ["a stereocentre and a stereo double bond", "C/C=C/[C@H](C)O"]
  ])("keeps the structure as drawn with %s", (_name, value) => {
    const source = { format: "smiles", value } as StructureSource;
    expect(enantiomerNeutralStructure(source)).toBe(source);
  });
});
