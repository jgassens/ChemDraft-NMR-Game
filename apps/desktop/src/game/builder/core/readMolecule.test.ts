// @vitest-environment jsdom
/**
 * Reading the builder's canvas one molecule object at a time: drawn and pasted molecules become targets in
 * OpenChemLib's canonical SMILES, and every refusal (the game reader's own, stereo, several parts, xenon) is
 * returned with its reason, never dropped.
 */
import { applyPatch, type ChemDraftDocument, type DocumentObject, type MoleculeObject } from "@chemdraft/chem-core";
import { createSmilesMolecule, SMILES_PASTE_SOURCE } from "@chemdraft/document-workflow-core";
import { depictSmiles2D } from "@chemdraft/ocl-adapter";
import { describe, expect, it, vi } from "vitest";
import { emptyGameDocument, pageMolecules } from "../../mark/molecule";
import { drawnDocument, type TestAtom } from "../../mark/testMolecules";
import { findBracket } from "../../mark/brackets";
import { MAX_BUILDER_PROBLEMS } from "./limits";
import {
  BRACKETS_REFUSAL, builderTargetRefusal, countCanvasMolecules, RADICAL_REFUSAL, readBuilderMolecule, readCanvas, ROUND_TRIP_REFUSAL,
  SEVERAL_PARTS_REFUSAL, SIZE_REFUSAL, STEREO_REFUSAL, TOO_MANY_MOLECULES, XENON_REFUSAL, type BuilderTarget
} from "./readMolecule";
import { canonical, MOLECULE_SET } from "./testSet";

/** Set to make the game's identity check fail, as for a drawing whose SMILES does not read back. */
const roundTrip = vi.hoisted(() => ({ fails: false }));
vi.mock("../../mark/solved", async importOriginal => {
  const actual = await importOriginal<typeof import("../../mark/solved")>();
  return { ...actual, isSolved: (...args: Parameters<typeof actual.isSolved>) => !roundTrip.fails && actual.isSolved(...args) };
});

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
    expect(radical).toMatchObject({ status: "refused", reason: RADICAL_REFUSAL });
    expect(builderTargetRefusal("C[CH2]")).toBe(RADICAL_REFUSAL);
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
    const reading = readCanvas(document);
    if (reading.status !== "read") throw new Error(reading.reason);
    const read = reading.molecules;
    expect(read.map(entry => [entry.objectId, entry.status])).toEqual([["a", "target"], ["b", "refused"], ["c", "target"]]);
    const [first, , third] = read as BuilderTarget[];
    expect(first.idcode).toBe(third.idcode);
    expect(first.smiles).toBe("CCO");
  });
});

describe("the canvas as a whole: the authoritative bracket gate, and the 60-molecule limit", () => {
  const canvasWith = (...molecules: MoleculeObject[]) => {
    let document = emptyGameDocument("canvas");
    for (const molecule of molecules) document = applyPatch(document, { op: "addObject", pageId: document.pages[0].id, object: molecule });
    return document;
  };
  /** A pair of square brackets around a molecule, as the bracket tool (Shift+T) draws them. */
  const bracketPair = (around: string): DocumentObject[] => (["open", "close"] as const).map((side, index) => ({
    id: `bracket-${side}`, type: "bracket", bracketKind: "square", side, pairId: "pair", x: 80 + index * 80, y: 80, width: 10, height: 60,
    rotation: 0, style: {}, containedObjectIds: [around]
  }) as DocumentObject);

  it("refuses a canvas with a bracket drawn by hand, whole: no tile is read", () => {
    let document = canvasWith(pasted("CCO", "a"), pasted("CC(C)=O", "b"));
    for (const object of bracketPair("a")) document = applyPatch(document, { op: "addObject", pageId: document.pages[0].id, object });
    const reading = readCanvas(document);
    expect(reading).toMatchObject({ status: "refused", reason: BRACKETS_REFUSAL });
    expect(reading.status === "refused" && reading.detail).toMatch(/bracket/);
  });

  it("refuses a canvas whose bracket group is kept inside an unknown embeddedobject, and a molecule carrying a repeat count", () => {
    const plain = canvasWith(pasted("CCO", "a"));
    const embedded = {
      id: "u1", type: "unknown-compatibility-object", sourceFormat: "cdxml", sourceObjectType: "embeddedobject", x: 0, y: 0, width: 1, height: 1,
      rotation: 0, style: {}, warning: "Unsupported CDXML object \"embeddedobject\" was preserved as an unknown compatibility object.",
      raw: { name: "embeddedobject", attributes: { id: "40" }, children: [{ name: "bracketedgroup", attributes: { id: "41" }, children: [] }] }
    };
    const withEmbedded: ChemDraftDocument = { ...plain, pages: [{ ...plain.pages[0]!, objects: [...plain.pages[0]!.objects, embedded as DocumentObject] }] };
    expect(readCanvas(withEmbedded)).toMatchObject({ status: "refused", reason: BRACKETS_REFUSAL });
    const counted = { ...pasted("CCO", "c"), compatibility: { sourceFormat: "cdxml", warnings: [], unknown: { RepeatCount: "3" } } } as MoleculeObject;
    expect(findBracket(canvasWith(counted))).toBeDefined();
    expect(readCanvas(canvasWith(counted))).toMatchObject({ status: "refused", reason: BRACKETS_REFUSAL });
    // On its own too, should a molecule be read outside readCanvas.
    expect(readBuilderMolecule(counted)).toMatchObject({ status: "refused", reason: BRACKETS_REFUSAL });
    expect(readCanvas(plain)).toMatchObject({ status: "read", molecules: [{ status: "target", smiles: "CCO" }] });
  });

  it("counts the canvas's molecules cheaply, and refuses more than 60 before reading any", () => {
    const molecule = pasted("CCO", "m0");
    const many = (count: number) => {
      const document = emptyGameDocument("many");
      const objects = Array.from({ length: count }, (_, index) => ({ ...molecule, id: `m${index}` }));
      return { ...document, pages: [{ ...document.pages[0]!, objects }] } as ChemDraftDocument;
    };
    expect(countCanvasMolecules(many(0))).toBe(0);
    expect(countCanvasMolecules(many(61))).toBe(61);
    expect(readCanvas(many(MAX_BUILDER_PROBLEMS + 1))).toEqual({ status: "refused", reason: TOO_MANY_MOLECULES(61) });
    expect(TOO_MANY_MOLECULES(61)).toMatch(/at most 60/);
    const sixty = readCanvas(many(MAX_BUILDER_PROBLEMS));
    expect(sixty.status === "read" && sixty.molecules.length).toBe(60);
  });
});

describe("the round trip comes before the wedge refusal", () => {
  /** Butan-2-ol with its configuration stated by a wedge. */
  const wedged = (): MoleculeObject => {
    const molecule = pasted("CC(O)CC", "w");
    const carbinol = molecule.atoms.findIndex(atom => atom.element === "O");
    const oxygen = molecule.atoms[carbinol]!.id;
    const centre = molecule.bonds.find(bond => bond.fromAtomId === oxygen || bond.toAtomId === oxygen)!;
    const centreId = centre.fromAtomId === oxygen ? centre.toAtomId : centre.fromAtomId;
    const methyl = molecule.bonds.find(bond => bond !== centre && (bond.fromAtomId === centreId || bond.toAtomId === centreId))!;
    const oriented = methyl.fromAtomId === centreId ? methyl : { ...methyl, fromAtomId: centreId, toAtomId: methyl.fromAtomId };
    return { ...molecule, bonds: molecule.bonds.map(bond => bond.id === methyl.id ? { ...oriented, display: { ...oriented.display, bondStyle: "wedge" } } : bond) } as MoleculeObject;
  };

  it("refuses a wedged drawing that does not read back for the round trip, so Play without stereo can never skip that check", () => {
    expect(readBuilderMolecule(wedged())).toMatchObject({ status: "refused", reason: STEREO_REFUSAL });
    roundTrip.fails = true;
    try {
      expect(readBuilderMolecule(wedged())).toMatchObject({ status: "refused", reason: ROUND_TRIP_REFUSAL });
    } finally {
      roundTrip.fails = false;
    }
  });
});

describe("one way to read the canvas", () => {
  it("has readCanvas only (the older readBuilderCanvas and its CanvasRefusedError are gone)", async () => {
    const exported = Object.keys(await import("./readMolecule"));
    expect(exported).toContain("readCanvas");
    expect(exported).not.toContain("readBuilderCanvas");
    expect(exported).not.toContain("CanvasRefusedError");
  });
});
