import { describe, expect, it } from "vitest";
import type { MoleculeBond, MoleculeObject } from "@chemdraft/chem-core";
import { doubleBondSideIsAutomatic, reconcileRingDoubleBondSides, ringInteriorDoubleBondSides } from "./index";

describe("a recorded default side beside an explicit source", () => {
  it("is automatic only with no doubleBondSideSource: a user's or a file's side equal to the default is explicit", () => {
    const bond = (display: MoleculeBond["display"]): MoleculeBond => ({ id: "b", fromAtomId: "x", toAtomId: "y", order: "double", display });
    expect(doubleBondSideIsAutomatic(bond({ doubleBondSide: "left", doubleBondDefaultSide: "left" }))).toBe(true);
    expect(doubleBondSideIsAutomatic(bond({ doubleBondSide: "left", doubleBondDefaultSide: "left", doubleBondSideSource: "user" }))).toBe(false);
    expect(doubleBondSideIsAutomatic(bond({ doubleBondSide: "left", doubleBondDefaultSide: "left", doubleBondSideSource: "imported" }))).toBe(false);
    expect(doubleBondSideIsAutomatic(bond({ doubleBondSide: "right", doubleBondDefaultSide: "left" }))).toBe(false);
  });
});

describe("ring-side repair and recorded defaults", () => {
  it("drops a default when moving the ring flips the side it repairs", () => {
    const square = (y: number): MoleculeObject => ({
      id: "m", type: "molecule", x: 0, y: 0, width: 20, height: 20, rotation: 0, style: {}, structureFormat: "smiles", structure: "C1=CCC1",
      atoms: [
        { id: "a", element: "C", x: 0, y: 0, formalCharge: 0 }, { id: "b", element: "C", x: 20, y: 0, formalCharge: 0 },
        { id: "c", element: "C", x: 20, y, formalCharge: 0 }, { id: "d", element: "C", x: 0, y, formalCharge: 0 }
      ],
      bonds: [
        { id: "ab", fromAtomId: "a", toAtomId: "b", order: "double" }, { id: "bc", fromAtomId: "b", toAtomId: "c", order: "single" },
        { id: "cd", fromAtomId: "c", toAtomId: "d", order: "single" }, { id: "da", fromAtomId: "d", toAtomId: "a", order: "single" }
      ],
      superatoms: [], rGroups: []
    });
    const inside = ringInteriorDoubleBondSides(square(20)).get("ab") as "left" | "right";
    const flipped = ringInteriorDoubleBondSides(square(-20)).get("ab");
    expect(flipped).not.toBe(inside);
    const withDefault = (object: MoleculeObject): MoleculeObject => ({ ...object, bonds: object.bonds.map(bond => bond.id === "ab"
      ? { ...bond, display: { doubleBondSide: inside, doubleBondDefaultSide: inside } } : bond) });
    const repaired = reconcileRingDoubleBondSides(withDefault(square(20)), withDefault(square(-20)))[0]!;
    expect(repaired.display).toEqual({ doubleBondSide: flipped });
  });
});
