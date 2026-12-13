import { describe, expect, it } from "vitest";
import {
  deserializeDocument, serializeDocument, type ChemDraftDocument, type MoleculeBond, type MoleculeObject
} from "@chemdraft/chem-core";
import { insertSmilesMolecule } from "@chemdraft/document-workflow-core";
import { renderedDoubleBondSide } from "@chemdraft/layout-engine";
import {
  applyMoleculeDoubleBondPosition,
  applyNativeAtomElementTarget,
  applyNativeMoleculeBondOrderValueTarget,
  applyNativeMoleculeDeleteTarget,
  createPhase4Document,
  insertNativeTemplateMolecule
} from "./documentWorkflow";

// Owner requirement: plain rings do not need the recorded default side (`doubleBondDefaultSide`), so a file
// with rings stays readable by 1.2.3: the writer drops it from ring bonds. An edit never changes a bond it did
// not touch, so a ring bond may carry one in memory. A ring side the app computed still behaves as a default once an edit
// opens the ring: an end relabelled O then draws the C=O centred.

const DEFAULT_FIELD = "doubleBondDefaultSide";

function molecule(document: ChemDraftDocument): MoleculeObject {
  return document.pages[0].objects.find((object): object is MoleculeObject => object.type === "molecule")!;
}
const bondById = (document: ChemDraftDocument, bondId: string) => molecule(document).bonds.find(bond => bond.id === bondId)!;
const side = (document: ChemDraftDocument, bondId: string) => renderedDoubleBondSide(molecule(document), bondById(document, bondId));
const relabel = (document: ChemDraftDocument, atomId: string, element: string) =>
  applyNativeAtomElementTarget(document, { kind: "atom", objectId: molecule(document).id, atomId, distanceToPointer: 0 }, element);
const eraseBond = (document: ChemDraftDocument, bond: MoleculeBond) => applyNativeMoleculeDeleteTarget(document, {
  kind: "bond", objectId: molecule(document).id, bondId: bond.id, fromAtomId: bond.fromAtomId, toAtomId: bond.toAtomId, distanceToPointer: 0
});
const makeDouble = (document: ChemDraftDocument, bond: MoleculeBond) => applyNativeMoleculeBondOrderValueTarget(document, {
  kind: "bond", objectId: molecule(document).id, bondId: bond.id, fromAtomId: bond.fromAtomId, toAtomId: bond.toAtomId, distanceToPointer: 0
}, "double");
const hasDefault = (document: ChemDraftDocument) => molecule(document).bonds.some(bond => bond.display?.doubleBondDefaultSide !== undefined);
const savedHeader = (document: ChemDraftDocument) => JSON.parse(serializeDocument(document)) as { minAppVersion?: string; ignorableFields?: string[] };

/** Benzene from a SMILES depiction (Kekulé), as a paste or Insert SMILES draws it. */
function smilesBenzene(): ChemDraftDocument {
  const atoms = Array.from({ length: 6 }, (_, index) => ({
    element: "C", x: Math.cos(index * Math.PI / 3), y: Math.sin(index * Math.PI / 3), charge: 0
  }));
  return insertSmilesMolecule(createPhase4Document("Ring"), { x: 300, y: 300 }, {
    atoms,
    bonds: atoms.map((_, index) => ({ from: index, to: (index + 1) % 6, order: index % 2 === 0 ? "double" as const : "single" as const, wedge: null }))
  }, "C1=CC=CC=C1");
}

/** The ring bond after `double` around the ring (shares double's `toAtomId` end): a single bond in benzene. */
function nextRingBond(document: ChemDraftDocument, double: MoleculeBond): MoleculeBond {
  return molecule(document).bonds.find(bond => bond.id !== double.id &&
    (bond.fromAtomId === double.toAtomId || bond.toAtomId === double.toAtomId))!;
}

describe("plain rings are written without a recorded default side", () => {
  it("a benzene template, a SMILES benzene and a cyclohexane bond made double save as 1.2.3-readable files", () => {
    const template = insertNativeTemplateMolecule(createPhase4Document("Ring"), { x: 300, y: 300 }, "benzene");
    expect(hasDefault(template)).toBe(false);
    expect(serializeDocument(template)).not.toContain(DEFAULT_FIELD);

    const smiles = smilesBenzene();
    const saved = serializeDocument(smiles);
    expect(saved).not.toContain(DEFAULT_FIELD);
    expect(savedHeader(smiles).minAppVersion ?? "1.1.1").not.toBe("1.2.4");
    // Reopened, the ring's sides are as drawn.
    const reopened = deserializeDocument(saved);
    for (const bond of molecule(smiles).bonds.filter(candidate => candidate.order === "double")) {
      expect(side(reopened, bond.id)).toBe(side(smiles, bond.id));
    }

    const cyclohexane = insertNativeTemplateMolecule(createPhase4Document("Ring"), { x: 300, y: 300 }, "cyclohexane");
    const ringBond = molecule(cyclohexane).bonds[0]!;
    const cyclohexene = makeDouble(cyclohexane, ringBond);
    expect(bondById(cyclohexene, ringBond.id).display?.doubleBondSide).toMatch(/^(left|right)$/);
    expect(hasDefault(cyclohexene)).toBe(false);
    expect(serializeDocument(cyclohexene)).not.toContain(DEFAULT_FIELD);
  });

  it("an edit elsewhere leaves a SMILES benzene's bonds as they were (defaults included); only the writer drops them", () => {
    const smiles = smilesBenzene();
    // SMILES insertion records the sides it computed as defaults, ring bonds included.
    expect(hasDefault(smiles)).toBe(true);
    const pyridine = relabel(smiles, molecule(smiles).atoms[0]!.id, "N");
    expect(molecule(pyridine).atoms[0]!.element).toBe("N");
    expect(molecule(pyridine).bonds).toEqual(molecule(smiles).bonds);
    for (const bond of molecule(pyridine).bonds.filter(candidate => candidate.order === "double")) {
      expect(side(pyridine, bond.id)).toBe(side(smiles, bond.id));
    }
    expect(serializeDocument(pyridine)).not.toContain(DEFAULT_FIELD);
    expect(savedHeader(pyridine).minAppVersion ?? "1.1.1").not.toBe("1.2.4");
  });
});

describe("a ring side the app computed, once an edit opens the ring", () => {
  it("benzene template: erase the ring bond next to a double, relabel its now-terminal carbon O, and the C=O draws centred", () => {
    const benzene = insertNativeTemplateMolecule(createPhase4Document("Ring"), { x: 300, y: 300 }, "benzene");
    const double = molecule(benzene).bonds.find(bond => bond.order === "double")!;
    const opened = eraseBond(benzene, nextRingBond(benzene, double));
    expect(molecule(opened).bonds).toHaveLength(5);
    const kept = bondById(opened, double.id);
    // Recorded as the default it was: the side the ring gave it, now drawn as automatic.
    expect(kept.display?.doubleBondSide).toBe(double.display?.doubleBondSide);
    expect(kept.display?.doubleBondDefaultSide).toBe(double.display?.doubleBondSide);
    expect(side(opened, double.id)).toBe(double.display?.doubleBondSide);
    const ketone = relabel(opened, double.toAtomId, "O");
    expect(side(ketone, double.id)).toBe("center");
  });

  it("does the same for a ring opened by erasing a ring atom, and for a methylated benzene from SMILES", () => {
    const benzene = insertNativeTemplateMolecule(createPhase4Document("Ring"), { x: 300, y: 300 }, "benzene");
    const double = molecule(benzene).bonds.find(bond => bond.order === "double")!;
    const far = nextRingBond(benzene, double);
    const farAtomId = far.fromAtomId === double.toAtomId ? far.toAtomId : far.fromAtomId;
    const opened = applyNativeMoleculeDeleteTarget(benzene, { kind: "atom", objectId: molecule(benzene).id, atomId: farAtomId, distanceToPointer: 0 });
    expect(side(relabel(opened, double.toAtomId, "O"), double.id)).toBe("center");

    const toluene = smilesBenzene();
    const methylated = molecule(toluene);
    const smilesDouble = methylated.bonds.find(bond => bond.order === "double")!;
    const chain = eraseBond(toluene, nextRingBond(toluene, smilesDouble));
    expect(side(relabel(chain, smilesDouble.toAtomId, "O"), smilesDouble.id)).toBe("center");
  });

  it("keeps a ring side the user chose, or a file stated, as chosen when the ring opens", () => {
    const benzene = insertNativeTemplateMolecule(createPhase4Document("Ring"), { x: 300, y: 300 }, "benzene");
    const double = molecule(benzene).bonds.find(bond => bond.order === "double")!;
    const chosen = applyMoleculeDoubleBondPosition(benzene, [{ objectId: molecule(benzene).id, bondId: double.id }], double.display!.doubleBondSide as "left" | "right");
    expect(bondById(chosen, double.id).display?.doubleBondSideSource).toBe("user");
    const opened = eraseBond(chosen, nextRingBond(chosen, double));
    expect(bondById(opened, double.id).display?.doubleBondDefaultSide).toBeUndefined();
    expect(side(relabel(opened, double.toAtomId, "O"), double.id)).toBe(double.display?.doubleBondSide);

    const imported = {
      ...benzene,
      pages: [{ ...benzene.pages[0], objects: [{ ...molecule(benzene), bonds: molecule(benzene).bonds.map(bond => bond.id === double.id
        ? { ...bond, display: { ...bond.display, doubleBondSideSource: "imported" as const } } : bond) }] }]
    } as ChemDraftDocument;
    const openedImport = eraseBond(imported, nextRingBond(imported, double));
    expect(side(relabel(openedImport, double.toAtomId, "O"), double.id)).toBe(double.display?.doubleBondSide);
  });

  it("saves an opened ring's recorded defaults (the chain's bonds are acyclic now)", () => {
    const benzene = insertNativeTemplateMolecule(createPhase4Document("Ring"), { x: 300, y: 300 }, "benzene");
    const double = molecule(benzene).bonds.find(bond => bond.order === "double")!;
    const opened = eraseBond(benzene, nextRingBond(benzene, double));
    // Opening the ring made all three of its double bonds acyclic.
    expect(molecule(opened).bonds.filter(bond => bond.display?.doubleBondDefaultSide !== undefined)).toHaveLength(3);
    const reopened = deserializeDocument(serializeDocument(opened));
    expect(bondById(reopened, double.id).display?.doubleBondDefaultSide).toBe(double.display?.doubleBondSide);
    expect(side(relabel(reopened, double.toAtomId, "O"), double.id)).toBe("center");
  });
});
