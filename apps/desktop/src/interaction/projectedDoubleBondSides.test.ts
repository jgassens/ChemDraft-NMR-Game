import { describe, expect, it } from "vitest";
import type { MoleculeObject } from "@chemdraft/chem-core";
import { doubleBondRendersSymmetric, renderedDoubleBondSide } from "@chemdraft/layout-engine";
import { defaultDoubleBondSide } from "@chemdraft/document-workflow-core";
import { projectedDoubleBondSides } from "./projectedDoubleBondSides";

/** Isobutene, CH2=C(CH3)2: `a` the terminal CH2, `b` the centre, `c` and `d` the methyls. */
function isobutene(display: MoleculeObject["bonds"][number]["display"]): MoleculeObject {
  return {
    id: "m", type: "molecule", x: 0, y: 0, width: 40, height: 40, rotation: 0, style: {}, structureFormat: "smiles", structure: "C=C(C)C",
    atoms: [
      { id: "a", element: "C", x: 20, y: 0, formalCharge: 0 }, { id: "b", element: "C", x: 20, y: 20, formalCharge: 0 },
      { id: "c", element: "C", x: 3, y: 30, formalCharge: 0 }, { id: "d", element: "C", x: 37, y: 30, formalCharge: 0 }
    ],
    bonds: [
      { id: "ab", fromAtomId: "a", toAtomId: "b", order: "double", ...(display ? { display } : {}) },
      { id: "bc", fromAtomId: "b", toAtomId: "c", order: "single" }, { id: "bd", fromAtomId: "b", toAtomId: "d", order: "single" }
    ],
    superatoms: [], rGroups: []
  };
}

describe("Spin 3D's projected double-bond sides", () => {
  it("records a recomputed acyclic side as the default, so a later relabel to O draws the C=O centred", () => {
    const computed = defaultDoubleBondSide(isobutene(undefined), isobutene(undefined).bonds[0]!) as "left" | "right";
    expect(computed).toMatch(/^(left|right)$/);
    const old = computed === "left" ? "right" : "left";
    // A default recorded for the other side in the pre-spin geometry; the flatten flips it.
    const molecule = isobutene({ doubleBondSide: old, doubleBondDefaultSide: old });
    const projected = { ...molecule, bonds: projectedDoubleBondSides(molecule) };
    expect(projected.bonds[0]!.display).toEqual({ doubleBondSide: computed, doubleBondDefaultSide: computed });
    expect(renderedDoubleBondSide(projected, projected.bonds[0]!)).toBe(computed);
    const ketone = { ...projected, atoms: projected.atoms.map(atom => atom.id === "a" ? { ...atom, element: "O" } : atom) };
    expect(doubleBondRendersSymmetric(ketone.atoms[0]!, ketone.atoms[1]!, ketone, ketone.bonds[0]!, undefined)).toBe(true);
  });

  it("leaves a ring bond that already has a side, and its recorded default, as they are", () => {
    const square: MoleculeObject = {
      id: "m", type: "molecule", x: 0, y: 0, width: 20, height: 20, rotation: 0, style: {}, structureFormat: "smiles", structure: "C1=CCC1",
      atoms: [
        { id: "a", element: "C", x: 0, y: 0, formalCharge: 0 }, { id: "b", element: "C", x: 20, y: 0, formalCharge: 0 },
        { id: "c", element: "C", x: 20, y: 20, formalCharge: 0 }, { id: "d", element: "C", x: 0, y: 20, formalCharge: 0 }
      ],
      bonds: [
        { id: "ab", fromAtomId: "a", toAtomId: "b", order: "double" }, { id: "bc", fromAtomId: "b", toAtomId: "c", order: "single" },
        { id: "cd", fromAtomId: "c", toAtomId: "d", order: "single" }, { id: "da", fromAtomId: "d", toAtomId: "a", order: "single" }
      ],
      superatoms: [], rGroups: []
    };
    const inside = projectedDoubleBondSides(square)[0]!.display?.doubleBondSide as "left" | "right";
    expect(inside).toMatch(/^(left|right)$/);
    const ring = { ...square, bonds: square.bonds.map(bond => bond.id === "ab"
      ? { ...bond, display: { doubleBondSide: inside, doubleBondDefaultSide: inside } } : bond) };
    const projected = projectedDoubleBondSides(ring);
    projected.forEach((bond, index) => expect(bond).toBe(ring.bonds[index]));
  });
});
