// @vitest-environment jsdom
/**
 * Reading the builder's canvas one molecule object at a time: drawn and pasted molecules become targets in
 * OpenChemLib's canonical SMILES, and every refusal (the game reader's own, stereo, several parts, xenon) is
 * returned with its reason, never dropped.
 */
import { applyPatch, type MoleculeObject } from "@chemdraft/chem-core";
import { createSmilesMolecule, SMILES_PASTE_SOURCE } from "@chemdraft/document-workflow-core";
import { depictSmiles2D } from "@chemdraft/ocl-adapter";
import { describe, expect, it } from "vitest";
import { emptyGameDocument, pageMolecules } from "../../mark/molecule";
import { drawnDocument, type TestAtom } from "../../mark/testMolecules";
import {
  builderTargetRefusal, readBuilderCanvas, readBuilderMolecule, SEVERAL_PARTS_REFUSAL, SIZE_REFUSAL, STEREO_REFUSAL, XENON_REFUSAL, type BuilderTarget
} from "./readMolecule";
import { canonical, MOLECULE_SET } from "./testSet";

/** A molecule as SMILES paste makes it (open E/Z where the SMILES states none). */
const pasted = (smiles: string, id = "m"): MoleculeObject => ({
  ...createSmilesMolecule(emptyGameDocument("paste"), { x: 120, y: 120 }, depictSmiles2D(smiles, { openUnspecifiedDoubleBonds: true }), smiles,
    SMILES_PASTE_SOURCE, { openUnspecifiedDoubleBonds: true }),
  id
});
const drawn = (atoms: readonly TestAtom[], bonds: readonly (readonly [number, number, number])[]) => pageMolecules(drawnDocument(atoms, bonds))[0];

describe("one molecule object", () => {
  it.each(MOLECULE_SET.filter(entry => !entry.smiles.includes("13")).map(entry => [entry.name, entry.smiles]))("pasted %s reads as its canonical SMILES", (_name, smiles) => {
    const read = readBuilderMolecule(pasted(smiles));
    expect(read).toMatchObject({ status: "target", objectId: "m", smiles });
  });

  it("reads a drawn isotope label and a drawn nitro group", () => {
    const labelled = readBuilderMolecule(drawn([{ element: "C", mass: 13 }, "C", "O", "O", "C"], [[0, 1, 1], [1, 2, 2], [1, 3, 1], [3, 4, 1]]));
    expect(labelled).toMatchObject({ status: "target", smiles: canonical("[13CH3]C(=O)OC"), formula: "C3H6O2" });
    const nitro = readBuilderMolecule(drawn(["C", "N", "O", "O"], [[0, 1, 1], [1, 2, 2], [1, 3, 2]]));
    expect(nitro).toMatchObject({ status: "target", smiles: canonical("C[N+](=O)[O-]") });
  });

  it("keeps a pasted but-2-ene with no stated E/Z, and refuses one whose E/Z is stated or drawn", () => {
    expect(readBuilderMolecule(pasted("CC=CC"))).toMatchObject({ status: "target", smiles: "CC=CC" });
    expect(readBuilderMolecule(pasted("C/C=C/C"))).toMatchObject({ status: "refused", reason: STEREO_REFUSAL });
    // Drawn with the bond tool, the double bond's geometry states E or Z.
    expect(readBuilderMolecule(drawn(["C", "C", "C", "C"], [[0, 1, 1], [1, 2, 2], [2, 3, 1]]))).toMatchObject({ status: "refused", reason: STEREO_REFUSAL });
    // A ring double bond states nothing.
    expect(readBuilderMolecule(pasted("C1=CCCCC1"))).toMatchObject({ status: "target" });
  });

  it("refuses a stated configuration (wedge or @)", () => {
    expect(readBuilderMolecule(pasted("C[C@H](O)CC"))).toMatchObject({ status: "refused", reason: STEREO_REFUSAL, smiles: canonical("C[C@H](O)CC") });
    expect(readBuilderMolecule(pasted("CC(O)CC"))).toMatchObject({ status: "target", smiles: canonical("CC(O)CC") });
  });

  it("refuses a drawn wedge or hash even where OpenChemLib reads no stereocentre from it (wedged ethane)", () => {
    const ethane = drawn(["C", "C"], [[0, 1, 1]]);
    expect(readBuilderMolecule(ethane)).toMatchObject({ status: "target", smiles: "CC" });
    for (const bondStyle of ["wedge", "hashed"] as const) {
      const styled = { ...ethane, bonds: ethane.bonds.map(bond => ({ ...bond, display: { ...bond.display, bondStyle } })) };
      expect(readBuilderMolecule(styled)).toMatchObject({ status: "refused", reason: STEREO_REFUSAL, smiles: "CC" });
    }
    // A wavy bond states that the configuration is unknown, and a bold one states none: neither is refused for stereo.
    for (const bondStyle of ["wavy", "bold"] as const) {
      const styled = { ...ethane, bonds: ethane.bonds.map(bond => ({ ...bond, display: { ...bond.display, bondStyle } })) };
      expect(readBuilderMolecule(styled)).not.toMatchObject({ reason: STEREO_REFUSAL });
    }
  });

  it("refuses a salt and separate pieces in one object, never splitting off a counterion", () => {
    expect(readBuilderMolecule(pasted("CC[N+](C)(C)C.[I-]"))).toEqual({ status: "refused", objectId: "m", reason: SEVERAL_PARTS_REFUSAL });
    expect(readBuilderMolecule(drawn(["C", "C", "O", "C"], [[0, 1, 1]]))).toMatchObject({ status: "refused", reason: SEVERAL_PARTS_REFUSAL });
    // The cation alone is a target.
    expect(readBuilderMolecule(pasted("CC[N+](C)(C)C"))).toMatchObject({ status: "target" });
  });

  it("keeps the game reader's refusals: a label that is not an element, a radical", () => {
    const label = readBuilderMolecule(drawn(["C", "Xy"], [[0, 1, 1]]));
    expect(label.status).toBe("refused");
    if (label.status === "refused") expect(label.reason).toMatch(/label is not an element/);
    const molecule = drawn(["C", "C"], [[0, 1, 1]]);
    const radical = readBuilderMolecule({ ...molecule, atoms: molecule.atoms.map((atom, index) => (index === 0 ? { ...atom, markRadicals: 1 } : atom)) });
    expect(radical.status).toBe("refused");
  });

  it("reads abbreviations as the groups they stand for, and refuses an R group", () => {
    expect(readBuilderMolecule(drawn(["C", "Ph"], [[0, 1, 1]]))).toMatchObject({ status: "target", smiles: canonical("Cc1ccccc1") });
    expect(readBuilderMolecule(drawn(["C", "CO2Et"], [[0, 1, 1]]))).toMatchObject({ status: "target", smiles: canonical("CC(=O)OCC") });
    for (const label of ["R", "R1"]) {
      const read = readBuilderMolecule(drawn(["C", label], [[0, 1, 1]]));
      expect(read.status).toBe("refused");
      if (read.status === "refused") expect(read.reason).toMatch(/label is not an element or a group/);
    }
  });

  it("refuses xenon, the fragments' placeholder", () => {
    expect(readBuilderMolecule(drawn(["C", "Xe"], [[0, 1, 1]]))).toMatchObject({ status: "refused", reason: XENON_REFUSAL });
    expect(builderTargetRefusal("C[Xe]")).toBeDefined();
  });

  it("refuses a target above 40 heavy atoms, drawn or by SMILES, and takes one of exactly 40", () => {
    expect(SIZE_REFUSAL).toBe("Too large for a problem set: at most 40 heavy atoms.");
    expect(builderTargetRefusal("C".repeat(41))).toBe(SIZE_REFUSAL);
    // Hydrogens (and deuterium) are not heavy atoms.
    expect(builderTargetRefusal(canonical(`[2H]${"C".repeat(40)}`))).toBeUndefined();
    expect(builderTargetRefusal(canonical("C".repeat(40)))).toBeUndefined();
    const chain = Array.from({ length: 41 }, () => "C");
    const bonds = chain.slice(1).map((_, index) => [index, index + 1, 1] as const);
    expect(readBuilderMolecule(drawn(chain, bonds))).toMatchObject({ status: "refused", reason: SIZE_REFUSAL });
  });

  it("refuses what the game's own reader would refuse as a target, by SMILES (a restored draft)", () => {
    expect(builderTargetRefusal("CC(")).toMatch(/The game would refuse it/);
    expect(builderTargetRefusal("C".repeat(101))).toMatch(/heavy atoms/);
    expect(builderTargetRefusal("CCO")).toBeUndefined();
    expect(builderTargetRefusal(canonical("C/C=C/C"))).toBe(STEREO_REFUSAL);
    expect(builderTargetRefusal("CC.O")).toBe(SEVERAL_PARTS_REFUSAL);
  });
});

describe("the canvas", () => {
  it("reads every molecule object on its own, in page order, duplicates as two problems", () => {
    let document = emptyGameDocument("canvas");
    for (const [id, smiles] of [["a", "CCO"], ["b", "CC[N+](C)(C)C.[I-]"], ["c", "CCO"]] as const) {
      document = applyPatch(document, { op: "addObject", pageId: document.pages[0].id, object: pasted(smiles, id) });
    }
    const read = readBuilderCanvas(document);
    expect(read.map(entry => [entry.objectId, entry.status])).toEqual([["a", "target"], ["b", "refused"], ["c", "target"]]);
    const [first, , third] = read as BuilderTarget[];
    expect(first.idcode).toBe(third.idcode);
    expect(first.smiles).toBe("CCO");
  });
});
