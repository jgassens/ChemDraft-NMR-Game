import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ChemDraftDocument, MoleculeObject } from "@chemdraft/chem-core";
import { doubleBondRendersSymmetric } from "@chemdraft/layout-engine";
import {
  applyFreeformSingleBondToolAtPoint, applyMoleculeDoubleBondPosition, applyNativeAtomElementTarget,
  applySingleBondToolAtPoint, createPhase4Document, getSelectedMolecule
} from "./documentWorkflow";
import { saveDrawingSettings } from "./drawingSettings";
import { createMoleculeInspectorModel } from "./moleculeInspectorModel";
import { MemoryStorage } from "./testSupport/memoryStorage";

beforeEach(() => {
  vi.stubGlobal("localStorage", new MemoryStorage());
  saveDrawingSettings({ defaultDoubleBond: "offset" });
});
afterEach(() => vi.unstubAllGlobals());

/** C-C=C drawn with the Offset preference: the new double bond records its computed side as a default. */
function propene(): ChemDraftDocument {
  const seed = applySingleBondToolAtPoint(createPhase4Document("Inspector default side"), { x: 300, y: 300 });
  const graph = getSelectedMolecule(seed)!, source = graph.atoms[1];
  return applyFreeformSingleBondToolAtPoint(seed, graph.id, source.id,
    { x: source.x + 40, y: source.y + 20 }, { bondOrder: "double" });
}

/** The same drawing with its terminal carbon relabelled O (a ketone-like C=O), which writes no bonds. */
function acetaldehyde(): ChemDraftDocument {
  const document = propene(), graph = getSelectedMolecule(document)!;
  return applyNativeAtomElementTarget(document,
    { objectId: graph.id, kind: "atom", atomId: graph.atoms.at(-1)!.id, distanceToPointer: 0 }, "O");
}

function doubleBond(document: ChemDraftDocument) {
  const graph = getSelectedMolecule(document)!;
  return { graph, bond: graph.bonds.find(bond => bond.order === "double")! };
}

function inspectorPosition(document: ChemDraftDocument) {
  const { graph, bond } = doubleBond(document);
  return createMoleculeInspectorModel(document, {
    selectedObjectIds: [graph.id], selectedPart: { objectId: graph.id, kind: "bond", bondId: bond.id }
  }).structure.doubleBondPosition;
}

function canvasCentres(document: ChemDraftDocument): boolean {
  const { graph, bond } = doubleBond(document);
  const atom = (id: string) => graph.atoms.find(candidate => candidate.id === id)!;
  return doubleBondRendersSymmetric(atom(bond.fromAtomId), atom(bond.toAtomId), graph as MoleculeObject, bond, undefined);
}

it("shows Automatic for a recorded default side on a C=O the canvas centres", () => {
  const document = acetaldehyde(), { bond } = doubleBond(document);
  expect(["left", "right"]).toContain(bond.display?.doubleBondSide);
  expect(bond.display?.doubleBondDefaultSide).toBe(bond.display?.doubleBondSide);
  expect(canvasCentres(document)).toBe(true);
  expect(inspectorPosition(document)).toEqual({ value: "automatic", mixed: false });
});

it("shows the stored side for a recorded default on a C=C the canvas draws offset", () => {
  const document = propene(), { bond } = doubleBond(document);
  expect(bond.display?.doubleBondDefaultSide).toBe(bond.display?.doubleBondSide);
  expect(canvasCentres(document)).toBe(false);
  expect(inspectorPosition(document)).toEqual({ value: bond.display?.doubleBondSide, mixed: false });
});

it("keeps a side chosen in the inspector as the user's choice, shown and drawn as chosen", () => {
  const document = acetaldehyde(), { graph, bond } = doubleBond(document);
  const side = bond.display!.doubleBondSide as "left" | "right";
  const chosen = applyMoleculeDoubleBondPosition(document, [{ objectId: graph.id, bondId: bond.id }], side);
  expect(doubleBond(chosen).bond.display).toMatchObject({ doubleBondSide: side, doubleBondSideSource: "user" });
  expect(doubleBond(chosen).bond.display?.doubleBondDefaultSide).toBeUndefined();
  expect(canvasCentres(chosen)).toBe(false);
  expect(inspectorPosition(chosen)).toEqual({ value: side, mixed: false });
});

it("shows a sourceless stored side on a C=O as stored, since the canvas honours it", () => {
  const document = structuredClone(acetaldehyde()), { bond } = doubleBond(document);
  delete bond.display!.doubleBondDefaultSide;
  expect(canvasCentres(document)).toBe(false);
  expect(inspectorPosition(document)).toEqual({ value: bond.display?.doubleBondSide, mixed: false });
});
