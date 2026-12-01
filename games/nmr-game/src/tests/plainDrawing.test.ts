import * as OCL from "openchemlib";
import { describe, expect, it } from "vitest";

import type { NmrPredictionResult, NmrResonance } from "@chemdraft/plugin-nmr-predictor/src/domain/contracts";

import { DIASTEREOTOPIC_SPLIT_FLAG, findDiastereotopicSites, withDiastereotopicSplit } from "../application/diastereotopicSplit";
import { enantiomerNeutralStructure } from "../application/enantiomers";
import { DIASTEREOTOPIC_SPLIT_SKIPPED_NOTE } from "../domain/spectrum";
import { hashPredictionInput, matchesHashes, oclIdCode, predictionInputIdCode, type StructureSource } from "../puzzles/identity";
import { getStarterPuzzle, puzzlesInLevel } from "../puzzles/starter";
import * as stereo from "../puzzles/stereo";
import { butanol3d, butene, ethanimine, PENTANEDIOL_3D_OR_GROUP, v2000 } from "./unusualStructures";

const smiles = (value: string): StructureSource => ({ format: "smiles", value });
const salt = "s";

/** Whether a drawing solves a current-rules code whose answer was `answer`; a drawing with no identity solves nothing. */
async function solves(answer: StructureSource, drawn: StructureSource): Promise<boolean> {
  const answerId = predictionInputIdCode(answer);
  const drawnId = predictionInputIdCode(drawn);
  if (answerId === undefined || drawnId === undefined) return false;
  return matchesHashes(salt, { predictionInput: await hashPredictionInput(salt, answerId) }, { predictionInputIdCode: drawnId });
}

/** One ¹H resonance of 2 H on each given carbon, as the predictor reports a CH2. */
function methylenes(atoms: readonly number[]): NmrPredictionResult {
  return {
    schemaVersion: "1", sourceFingerprint: "fp", backend: { id: "fake", version: "0", method: "fake" }, warnings: [],
    generatedAt: "1970-01-01T00:00:00.000Z",
    resonances: atoms.map((atom): NmrResonance => ({
      id: `h-${atom}`, nucleus: "1H", source: "model", method: "GNN prediction", evidence: { method: "gnn" }, deltaPpm: 1.5,
      atomRefs: [{ sourceAtomIndex: atom, element: "H", equivalentCount: 2 }], equivalentNuclei: 2,
      multiplet: { label: "m", couplings: [] }, flags: []
    }))
  } as NmrPredictionResult;
}

/** The split result for a structure: no peak is split and the note appears exactly once. */
function expectDeclined(structure: StructureSource, carbons: readonly number[]) {
  expect(findDiastereotopicSites(structure).size).toBe(0);
  const raw = methylenes(carbons);
  const result = withDiastereotopicSplit(raw, structure, { fromPinnedPredictor: true });
  expect(result.resonances).toEqual(raw.resonances);
  expect(result.resonances.some(item => item.flags.includes(DIASTEREOTOPIC_SPLIT_FLAG))).toBe(false);
  expect(result.warnings.map(warning => warning.message)).toEqual([DIASTEREOTOPIC_SPLIT_SKIPPED_NOTE]);
}

describe("a drawn double-bond geometry is never lost by an accepting identity", () => {
  it("never solves E-ethanimine with Z-ethanimine, or Z with E (hydrogen drawn on nitrogen)", async () => {
    const [e, z] = [ethanimine(true), ethanimine(false)];
    // OpenChemLib reads no stereo in either drawing, so their ID codes are one and the same.
    expect(oclIdCode(e)).toBe(oclIdCode(z));
    expect(await solves(e, z)).toBe(false);
    expect(await solves(z, e)).toBe(false);
    // No ID code records the drawn geometry, so neither drawing has an identity at all.
    expect(predictionInputIdCode(e)).toBeUndefined();
    expect(predictionInputIdCode(z)).toBeUndefined();
    // Ethanimine with no hydrogen drawn fixes no geometry: it is identified, and neither drawing solves it.
    const undrawn = smiles("CC=N");
    expect(predictionInputIdCode(undrawn)).toBe(oclIdCode(undrawn));
    expect(await solves(undrawn, undrawn)).toBe(true);
    expect(await solves(undrawn, e)).toBe(false);
    expect(await solves(undrawn, z)).toBe(false);
  });

  it("never solves E-2-butene with Z-2-butene, or Z with E, and still solves each with itself (azomethane too)", async () => {
    for (const [e, z] of [[butene(true), butene(false)], [smiles("C/C=C/C"), smiles("C/C=C\\C")], [smiles("C/N=N/C"), smiles("C/N=N\\C")]]) {
      expect(await solves(e, z)).toBe(false);
      expect(await solves(z, e)).toBe(false);
      expect(await solves(e, e)).toBe(true);
      expect(await solves(z, z)).toBe(true);
    }
    expect(await solves(butene(true), smiles("C/C=C/C"))).toBe(true);
    expect(await solves(butene(false), smiles("C/C=C/C"))).toBe(false);
  });

  it("keeps the count and E/Z of every stereo bond between a drawing and its identity", () => {
    const descriptors = (source: StructureSource) => stereo.stereoBondDescriptors(stereo.parseStructure(source));
    expect(descriptors(ethanimine(true))).not.toBe(descriptors(ethanimine(false)));
    expect(descriptors(smiles("CC=N"))).toBe("");
    expect(descriptors(butene(true))).toBe(descriptors(smiles("C/C=C/C")));
    expect(descriptors(butene(false))).toBe(descriptors(smiles("C/C=C\\C")));
    expect(descriptors(smiles("C/C=C/C=C\\C"))).toBe(descriptors(smiles("C/C=C\\C=C\\C")));
    expect(descriptors(smiles("C/C=C/C=C\\C"))).not.toBe(descriptors(smiles("C/C=C/C=C/C")));
    // Hydrogens drawn where they fix nothing change nothing: a =CH2 with one or both drawn, an aldehyde H.
    for (const value of ["C=CC", "[H]C([H])=CC", "[H]C(C)=O", "CC(O)C=C"]) expect(descriptors(smiles(value)), value).toBe("");
    // An ordinary drawing's identity records its geometry: every such drawing keeps an identity.
    for (const value of ["C/C=C/C", "C/C=C\\C", "CC=CC", "C/C=N/O", "C/C=C/[C@H](C)O", "C1CCCCC=C1", "CC(C)=CC"]) {
      expect(predictionInputIdCode(smiles(value)), value).toBeDefined();
    }
  });
});

describe("plain drawings", () => {
  const plain = (source: StructureSource) => stereo.isPlainDrawing(stereo.parseStructure(source));
  const molfile = (value: string, edit: (molecule: OCL.Molecule) => void = () => {}): StructureSource => {
    const molecule = OCL.Molecule.fromSmiles(value);
    molecule.inventCoordinates();
    edit(molecule);
    return { format: "molfile-v3000", value: molecule.toMolfileV3() };
  };

  it("accepts flat single molecules with absolute stereo, wedged or not", () => {
    for (const value of ["CCO", "CCC(C)O", "CC[C@H](C)O", "C/C=C/[C@@H](C)O", "C[C@H](O)C[C@@H](C)O", "[H]C(C)(O)CC"]) {
      expect(plain(smiles(value)), value).toBe(true);
      expect(plain(molfile(value)), value).toBe(true);
    }
    expect(plain(butene(true))).toBe(true);
    expect(plain(ethanimine(true))).toBe(true);
  });

  it.each([
    ["a 3D conformer", butanol3d(true)],
    ["a 3D conformer without wedges", butanol3d(false)],
    ["an explicit [1H]", smiles("[1H]CCC(O)C=C")],
    ["deuterium", smiles("CC([2H])C(C)O")],
    ["a 13C label", smiles("[13CH3]CO")],
    ["an enhanced stereo OR group", PENTANEDIOL_3D_OR_GROUP],
    ["an enhanced stereo AND group", molfile("CC[C@H](C)O", molecule => molecule.setAtomESR(2, OCL.Molecule.cESRTypeAnd, 0))],
    ["a wedge without the V2000 chiral flag", v2000([[2.6, 0, 0, "C"], [1.73, -0.5, 0, "C"], [0.87, 0, 0, "C"], [0.87, 1, 0, "C"], [0, -0.5, 0, "O"]],
      ["  1  2  1  0", "  2  3  1  0", "  3  4  1  0", "  3  5  1  1"])],
    ["two molecules", smiles("CC[C@H](F)C.CCO")]
  ])("declines %s", (_name, source) => {
    expect(plain(source)).toBe(false);
    // Predicted exactly as drawn, and identified only by the exact drawn structure.
    expect(enantiomerNeutralStructure(source)).toBe(source);
    expect(predictionInputIdCode(source)).toBe(oclIdCode(source));
  });
});

describe("unusual structures get no split, no normalised input and only their exact identity", () => {
  it("does not split a 3D V3000 2,4-pentanediol whose stereocentres are in an OR group", () => {
    expectDeclined(PENTANEDIOL_3D_OR_GROUP, [3]);
    expect(enantiomerNeutralStructure(PENTANEDIOL_3D_OR_GROUP)).toBe(PENTANEDIOL_3D_OR_GROUP);
    expect(predictionInputIdCode(PENTANEDIOL_3D_OR_GROUP)).toBe(oclIdCode(PENTANEDIOL_3D_OR_GROUP));
  });

  it("gives [1H]CCC(O)C=C and C=CC(O)CC[1H] the same result: no split", () => {
    // The labelled carbon is no CH2 (one ordinary H); C4 and the =CH2 are, at these indices in each order.
    expectDeclined(smiles("[1H]CCC(O)C=C"), [2, 6]);
    expectDeclined(smiles("C=CC(O)CC[1H]"), [0, 4]);
    for (const value of ["CC([2H])C(C)O", "[13CH3]CC(C)O"]) expect(findDiastereotopicSites(smiles(value)).size, value).toBe(0);
  });

  it("does not split two molecules drawn together", () => {
    expectDeclined(smiles("CC[C@H](F)C.CCO"), [1, 6]);
    expectDeclined(smiles("CCO.CC[C@H](F)C"), [1, 4]);
  });

  it("reads a 3D conformer of 2-butanol without failing, and matches it only by its exact identity", async () => {
    const level5 = puzzlesInLevel(5).find(entry => entry.name === "2-Butanol")!;
    const starter = (await getStarterPuzzle(level5.index))!;
    for (const conformer of [butanol3d(true), butanol3d(false)]) {
      expectDeclined(conformer, [1]);
      expect(enantiomerNeutralStructure(conformer)).toBe(conformer);
      const exact = oclIdCode(conformer);
      expect(predictionInputIdCode(conformer)).toBe(exact);
      // Its identity is the configuration its coordinates give, never the racemate a plain drawing is predicted as.
      expect(exact).not.toBe(oclIdCode(smiles("CCC(C)O")));
      expect(await solves(conformer, conformer)).toBe(true);
      for (const other of ["CCC(C)O", "CC[C@H](C)O", "CC[C@@H](C)O"]) {
        expect(await solves(conformer, smiles(other)), other).toBe(false);
        expect(await solves(smiles(other), conformer), other).toBe(false);
      }
      expect(await matchesHashes(starter.salt!, starter.hashes!, { predictionInputIdCode: predictionInputIdCode(conformer) })).toBe(false);
    }
    expect(oclIdCode(butanol3d(true))).toBe(oclIdCode(smiles("CC[C@H](C)O")));
  });
});
