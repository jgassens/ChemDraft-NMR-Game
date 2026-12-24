/**
 * Test helpers (imported by tests only): a ChemDraft document holding one molecule built from element
 * labels and [a1, a2, order] bonds, and the drawing read as the game reads it.
 */
import { applyPatch, type ChemDraftDocument, type MoleculeAtom } from "@chemdraft/chem-core";
import type { NmrPredictionResult } from "@nmr-game/core/predictor";
import * as OCL from "openchemlib";
import { readAssembledGraph } from "./assembledStructure";
import { closestAtomPair, type FragmentAssembly, type FragmentView, type PortRef } from "./assembly";
import { FRAGMENT_TOOLBAR_SIZE, fragmentPageLayout, type FragmentPageLayout, type Size } from "./fragmentLayout";
import { documentBondLength, emptyGameDocument, nativeMolecule, readMolecule } from "./molecule";

export type TestAtom = string | { element: string; charge?: number; mass?: number };

const ORDERS = ["single", "double", "triple"] as const;

export function drawnDocument(elements: readonly TestAtom[], bonds: readonly (readonly [number, number, number])[]): ChemDraftDocument {
  const document = emptyGameDocument("test");
  const atoms: MoleculeAtom[] = elements.map((entry, index) => {
    const { element, charge, mass } = typeof entry === "string" ? { element: entry, charge: 0, mass: undefined } : entry;
    return { id: `a${index}`, element, x: 60 + index * 22, y: 100 + (index % 2) * 12, formalCharge: charge ?? 0, ...(mass ? { isotope: mass } : {}) };
  });
  const molecule = nativeMolecule(document, "m", atoms, bonds.map(([a1, a2, order], index) => ({
    id: `b${index}`, fromAtomId: `a${a1}`, toAtomId: `a${a2}`, order: ORDERS[order - 1]
  })));
  return applyPatch(document, { op: "addObject", pageId: document.pages[0].id, object: molecule });
}

/** The structure the game reads from such a drawing. */
export const drawnStructure = (elements: readonly TestAtom[], bonds: readonly (readonly [number, number, number])[]) =>
  readMolecule(drawnDocument(elements, bonds)).structure;

/** The structure Fragments mode reads from an assembly: the current piece, open valences as H (empty while there is none). */
export const assembledRead = (assembly: FragmentAssembly) => readAssembledGraph(assembly.structureGraph());
export const assembledStructure = (assembly: FragmentAssembly) => assembledRead(assembly).structure;

/**
 * Generated fragments' ports, paired by the target bond they were cut from. A port with no cut bond (a
 * hydrogen fragment's, or one a test added) throws, unless `skipUncut`: then it is left out.
 */
export function cutBondPairs(assembly: FragmentAssembly, skipUncut = false): PortRef[][] {
  const portsByBond = new Map<number, PortRef[]>();
  for (const fragment of assembly.fragments) {
    for (const port of fragment.ports) {
      const star = fragment.atomIds.indexOf(port.starAtomId);
      const bond = fragment.template.bonds.find(b => b.a1 === star || b.a2 === star)!;
      if (bond.source === undefined) {
        if (skipUncut) continue;
        throw new Error(`port ${port.id} has no source bond`);
      }
      portsByBond.set(bond.source, [...(portsByBond.get(bond.source) ?? []), { fragmentId: fragment.id, portId: port.id }]);
    }
  }
  return [...portsByBond.values()];
}

/**
 * The closest two drawn points on the assembly's canvas, in bond lengths at its zoom: any two atoms of one
 * molecule, and any atom or port badge of one cluster against any atom or badge of another (a badge
 * counted as the circle it is, so two touching badges are 0 apart).
 */
export function closestAtoms(assembly: FragmentAssembly): number {
  const bondLength = documentBondLength(assembly.document);
  const within = Math.min(...assembly.molecules.map(molecule => closestAtomPair(molecule, bondLength)));
  return Math.min(within, closestAcrossClustersPx(assembly) / (bondLength * assembly.zoom));
}

/** The smallest canvas gap between an atom or port badge of one cluster and one of another (Infinity for one cluster). */
export function closestAcrossClustersPx(assembly: FragmentAssembly): number {
  const badges = assembly.openValenceAtomIds();
  const points = assembly.molecules.map(molecule => molecule.atoms.map(atom => ({
    ...assembly.toCanvas(atom), radius: badges.has(atom.id) ? assembly.badgeRadius : 0
  })));
  let closest = Infinity;
  for (let i = 0; i < points.length; i++) {
    for (let j = i + 1; j < points.length; j++) {
      for (const a of points[i]) {
        for (const b of points[j]) closest = Math.min(closest, Math.hypot(a.x - b.x, a.y - b.y) - a.radius - b.radius);
      }
    }
  }
  return closest;
}

/** His page's UI at its natural sizes, as measured in Chrome (the toolbar as fragmentLayout.ts reserves it, mode switch; notices, Debug panel and congratulations card when shown). */
export const PAGE_UI = {
  toolbar: FRAGMENT_TOOLBAR_SIZE.desktop, modeSwitch: { width: 142, height: 30 },
  notice: { width: 320, height: 40 }, debug: { width: 384, height: 258 }, congrats: { width: 448, height: 170 }
} as const;

/**
 * Fragments mode's page at a window size (the header is 72 px tall, 88 px on a phone where it wraps): its
 * layout, and the view the assembly places clusters in. `toolbar` replaces the toolbar's natural size.
 */
export function pageAt(
  width: number, height: number, shown: { hud?: Size; congrats?: Size; toolbar?: Size } = {}
): { layout: FragmentPageLayout; view: FragmentView } {
  const workspaceHeight = height - (width < 640 ? 88 : 72);
  const layout = fragmentPageLayout({
    width, height: workspaceHeight, toolbar: shown.toolbar ?? PAGE_UI.toolbar, modeSwitch: PAGE_UI.modeSwitch,
    hud: shown.hud ?? { width: 0, height: 0 }, ...(shown.congrats ? { congrats: shown.congrats } : {}),
    spectrumHeight: width >= 640 ? 315 : 290
  });
  const { viewport } = layout;
  return {
    layout,
    view: {
      width: viewport.maxX - viewport.minX, height: viewport.maxY - viewport.minY,
      pageLeft: viewport.minX, pageTop: viewport.minY, pageWidth: width
    }
  };
}

/**
 * The predictor's structure readback of a SMILES (the result's `depiction`, as its OpenChemLib engine writes
 * it: atoms in its order, charges and bonds), for fake predictions that must pass the letters' gate.
 */
export function predictorReadback(smiles: string): NonNullable<NmrPredictionResult["depiction"]> {
  const molecule = OCL.Molecule.fromSmiles(smiles);
  return {
    atoms: Array.from({ length: molecule.getAllAtoms() }, (_, index) => ({
      index, x: 0, y: 0, element: molecule.getAtomLabel(index), ...(molecule.getAtomCharge(index) ? { charge: molecule.getAtomCharge(index) } : {})
    })),
    bonds: Array.from({ length: molecule.getAllBonds() }, (_, bond) => ({
      from: molecule.getBondAtom(0, bond), to: molecule.getBondAtom(1, bond), order: molecule.getBondOrder(bond)
    }))
  };
}
