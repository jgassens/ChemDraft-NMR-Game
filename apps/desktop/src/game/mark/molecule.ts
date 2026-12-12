/**
 * Mark Elliott's drawing graph (atoms with canvas coordinates, bonds with integer orders) and its
 * direct conversion into an OpenChemLib Molecule. OpenChemLib is the only chemistry model here: the
 * implicit hydrogens, formula, SMILES and stereocentres the page shows all come from the Molecule.
 */
import * as OCL from "openchemlib";

export interface DrawAtom {
  id: number;
  element: string;
  x: number;
  y: number;
  /** Formal charge (Mark's SMILES atoms and fragments carry it; the draw tools never set it). */
  charge?: number;
  /** Isotope mass number (a fragment cut from a labelled target, e.g. 13 for [13CH3]); absent for natural abundance. */
  mass?: number;
}

export interface DrawBond {
  id: number;
  a1: number;
  a2: number;
  order: number;
}

export interface DrawGraph {
  atoms: readonly DrawAtom[];
  bonds: readonly DrawBond[];
}

/** Mark's bond length in canvas pixels; molfile coordinates are scaled so that it becomes 1.5 Å. */
export const BOND_LEN = 46;
const MOLFILE_SCALE = 1.5 / BOND_LEN;

/**
 * Charges and bond orders with every neutral pentavalent nitro group N(=O)=O written in its
 * charge-separated form [N+](=O)[O-], as OpenChemLib reads the same group from a SMILES. Mark's draw tools
 * have no charge, so a drawn nitro group is N(=O)=O; it is the same structure as the target's
 * [N+](=O)[O-]. Matched: a neutral N with exactly three neighbours, one bonded singly to any atom and two
 * terminal neutral O atoms each bonded doubly to it. The second of those O atoms (in graph order) becomes
 * the single-bonded O⁻. Nothing else changes.
 */
export function normalizedChargesAndOrders(graph: DrawGraph): { charges: number[]; orders: number[] } {
  const charges = graph.atoms.map(atom => atom.charge ?? 0);
  const orders = graph.bonds.map(bond => bond.order);
  const incident: number[][] = graph.atoms.map(() => []);
  graph.bonds.forEach((bond, position) => {
    if (bond.a1 === bond.a2) return;
    incident[bond.a1]?.push(position);
    incident[bond.a2]?.push(position);
  });
  graph.atoms.forEach((atom, index) => {
    if (atom.element !== "N" || charges[index] !== 0 || incident[index].length !== 3) return;
    const oxygenBonds: number[] = [];
    let singleBonds = 0;
    for (const position of incident[index]) {
      const bond = graph.bonds[position];
      const other = bond.a1 === index ? bond.a2 : bond.a1;
      const terminalOxygen = graph.atoms[other].element === "O" && charges[other] === 0 && incident[other].length === 1;
      if (terminalOxygen && orders[position] === 2) oxygenBonds.push(position);
      else if (orders[position] === 1) singleBonds++;
    }
    if (oxygenBonds.length !== 2 || singleBonds !== 1) return;
    const position = oxygenBonds[1];
    const bond = graph.bonds[position];
    const oxygen = bond.a1 === index ? bond.a2 : bond.a1;
    charges[index] = 1;
    charges[oxygen] = -1;
    orders[position] = 1;
  });
  return { charges, orders };
}

/**
 * Build an OpenChemLib Molecule from the drawing graph: one atom per graph atom, in graph order (so
 * Molecule atom i is graph atom i), with its element, formal charge, isotope mass and canvas position
 * (y flipped), and one bond per graph bond with its order. A drawn nitro group N(=O)=O is written as
 * [N+](=O)[O-] (normalizedChargesAndOrders). Implicit hydrogens are OpenChemLib's.
 */
export function graphToMolecule(graph: DrawGraph): OCL.Molecule {
  const molecule = new OCL.Molecule(Math.max(1, graph.atoms.length), Math.max(1, graph.bonds.length));
  const { charges, orders } = normalizedChargesAndOrders(graph);
  graph.atoms.forEach((atom, position) => {
    const index = molecule.addAtom(OCL.Molecule.getAtomicNoFromLabel(atom.element));
    if (charges[position]) molecule.setAtomCharge(index, charges[position]);
    if (atom.mass) molecule.setAtomMass(index, atom.mass);
    molecule.setAtomX(index, atom.x * MOLFILE_SCALE);
    molecule.setAtomY(index, -atom.y * MOLFILE_SCALE);
  });
  graph.bonds.forEach((bond, position) => {
    const index = molecule.addBond(bond.a1, bond.a2);
    molecule.setBondOrder(index, Math.min(3, Math.max(1, orders[position])));
  });
  molecule.ensureHelperArrays(OCL.Molecule.cHelperRings);
  return molecule;
}

/** Implicit hydrogens per graph atom, from OpenChemLib. */
export function implicitHydrogens(molecule: OCL.Molecule): number[] {
  return Array.from({ length: molecule.getAllAtoms() }, (_, atom) => molecule.getImplicitHydrogens(atom));
}

/** Element counts (hydrogens included) of a Molecule. */
export function elementCounts(molecule: OCL.Molecule): Record<string, number> {
  const counts: Record<string, number> = {};
  for (let atom = 0; atom < molecule.getAllAtoms(); atom++) {
    const label = molecule.getAtomLabel(atom);
    counts[label] = (counts[label] ?? 0) + 1;
    const hydrogens = molecule.getImplicitHydrogens(atom);
    if (hydrogens > 0) counts.H = (counts.H ?? 0) + hydrogens;
  }
  return counts;
}

/** Hill order (C, H, then alphabetical), as Mark's formula and remaining-atoms readouts use it. */
export function hillOrder(elements: Iterable<string>): string[] {
  const set = new Set(elements);
  return ["C", "H", ...[...set].filter(element => element !== "C" && element !== "H").sort()].filter(element => set.has(element));
}

export function formulaFromCounts(counts: Readonly<Record<string, number>>): string {
  const text = hillOrder(Object.keys(counts))
    .filter(element => counts[element] > 0)
    .map(element => `${element}${counts[element] > 1 ? counts[element] : ""}`)
    .join("");
  return text || "—";
}

/** OpenChemLib's SMILES of a drawing, one per connected fragment, joined with " . " as Mark's debug panel does. */
export function fragmentSmiles(molecule: OCL.Molecule): string[] {
  if (molecule.getAllAtoms() === 0) return [];
  return molecule.getFragments().map(fragment => fragment.toIsomericSmiles());
}

/** Atoms OpenChemLib perceives as stereocentres (Mark's amber chirality ring). */
export function stereoCenters(molecule: OCL.Molecule): Set<number> {
  const centres = new Set<number>();
  if (molecule.getAllAtoms() === 0) return centres;
  molecule.ensureHelperArrays(OCL.Molecule.cHelperParities);
  for (let atom = 0; atom < molecule.getAtoms(); atom++) {
    if (molecule.isAtomStereoCenter(atom)) centres.add(atom);
  }
  return centres;
}
