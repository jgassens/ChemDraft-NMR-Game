import type { MoleculeObject } from "@chemdraft/chem-core";
import { doubleBondRendersSymmetric, isDefaultCenteredDoubleBond, reconcileRingDoubleBondSides,
  ringInteriorDoubleBondSides, smallestRingAtomIdsByBondId } from "@chemdraft/layout-engine";
import { defaultDoubleBondSide, displayWithDefaultDoubleBondSide } from "@chemdraft/document-workflow-core";

/** Store the same offsets for the live projection and the flattened drawing. */
export function projectedDoubleBondSides(molecule: MoleculeObject, before = molecule): MoleculeObject["bonds"] {
  const rings = smallestRingAtomIdsByBondId(molecule);
  const ringSides = ringInteriorDoubleBondSides(molecule, rings);
  const atoms = new Map(molecule.atoms.map((atom) => [atom.id, atom]));
  return reconcileRingDoubleBondSides(before, molecule, rings).map((bond) => {
    if (bond.order !== "double" || bond.display?.doubleBondSide === "center") return bond;
    if (rings.has(bond.id)) {
      // A ring's interior, stored sourceless (the ring's own provenance), with no recorded default; a
      // ring bond that already has a side keeps its display as it is.
      const inside = ringSides.get(bond.id);
      if (!inside || bond.display?.doubleBondSide !== undefined) return bond;
      return { ...bond, display: { ...bond.display, doubleBondSide: inside } };
    }
    // A user-selected side on a Center-default bond is a display choice, not a ring-interior hint.
    if (isDefaultCenteredDoubleBond(molecule, bond) &&
      (bond.display?.doubleBondSide === "left" || bond.display?.doubleBondSide === "right")) return bond;
    const from = atoms.get(bond.fromAtomId);
    const to = atoms.get(bond.toAtomId);
    // Baking an explicit side would turn a symmetric straddle into a one-sided bond. Otherwise the side is
    // recomputed for the projected geometry: the app's, so it is recorded as the default (an earlier default
    // for another side would leave the new side reading as chosen, and a later relabel to C=O offset).
    const side = from && to && doubleBondRendersSymmetric(from, to, molecule, bond, undefined)
      ? undefined : defaultDoubleBondSide(molecule, bond);
    const display = displayWithDefaultDoubleBondSide(bond.display, side);
    const next = { ...bond, display };
    if (display === undefined) delete next.display;
    return next;
  });
}
