/**
 * The Problem Setter's own valence table: the elements a problem may hold, and the valences each may have with
 * its formal charge. It is applied to every atom of a pasted SMILES (as OpenChemLib read it, and as the game reads
 * the drawing that landed) and of every drawn target (builderTargetRefusal), and it never asks OpenChemLib what a
 * valence should be (not getFreeValence, not its abnormal-valence flags).
 *
 * An atom's occupied valence is the sum of its bond orders (bonds to hydrogen atoms of their own, D and T
 * included) plus its implicit hydrogens. It must be one of the table's values for its element and charge:
 * C 4 (C+ 3, C- 3); N 3 (N+ 4, N- 2); O 2 (O+ 3, O- 1); S 2, 4 or 6 (S+ 3: a sulfoxide written C[S+](C)[O-], or a
 * sulfonium); P 3 or 5; F, Cl, Br, I 1; B 3; H 1. An element, or a charge, the table does not list is refused.
 */
import * as OCL from "openchemlib";

/** Atomic number → symbol → formal charge → allowed valences. */
const TABLE: ReadonlyMap<number, { symbol: string; valences: ReadonlyMap<number, readonly number[]> }> = new Map([
  [6, { symbol: "C", valences: new Map([[0, [4]], [1, [3]], [-1, [3]]]) }],
  [7, { symbol: "N", valences: new Map([[0, [3]], [1, [4]], [-1, [2]]]) }],
  [8, { symbol: "O", valences: new Map([[0, [2]], [1, [3]], [-1, [1]]]) }],
  [16, { symbol: "S", valences: new Map([[0, [2, 4, 6]], [1, [3]]]) }],
  [15, { symbol: "P", valences: new Map([[0, [3, 5]]]) }],
  [9, { symbol: "F", valences: new Map([[0, [1]]]) }],
  [17, { symbol: "Cl", valences: new Map([[0, [1]]]) }],
  [35, { symbol: "Br", valences: new Map([[0, [1]]]) }],
  [53, { symbol: "I", valences: new Map([[0, [1]]]) }],
  [5, { symbol: "B", valences: new Map([[0, [3]]]) }],
  [1, { symbol: "H", valences: new Map([[0, [1]]]) }]
]);

/** The table's element symbols, in the order the messages list them. */
export const TABLE_ELEMENTS: readonly string[] = ["C", "H", "N", "O", "S", "P", "B", "F", "Cl", "Br", "I"];

/** The symbol → atomic number of the table's elements (D and T are hydrogen). */
export const TABLE_ATOMIC_NUMBER: ReadonlyMap<string, number> = new Map([...TABLE].map(([number, entry]) => [entry.symbol, number]));

/** The charged forms the table takes, as a tutor reads them: "C+, C-, N+, N-, O+, O- and S+". */
export const TABLE_CHARGED_NAMES: string = (() => {
  const names = [...TABLE.values()].flatMap(entry => [...entry.valences.keys()].filter(charge => charge !== 0).map(charge => chargedName(entry.symbol, charge)));
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
})();

/** The valences the table allows an element (by symbol) with a charge; undefined when it lists none. */
export function tableValences(symbol: string, charge: number): readonly number[] | undefined {
  const number = TABLE_ATOMIC_NUMBER.get(symbol);
  return number === undefined ? undefined : TABLE.get(number)!.valences.get(charge);
}

/** An element and charge as a tutor reads them: "C", "N+", "O-", "S2+". */
export function chargedName(symbol: string, charge: number): string {
  if (charge === 0) return symbol;
  return `${symbol}${Math.abs(charge) > 1 ? Math.abs(charge) : ""}${charge > 0 ? "+" : "-"}`;
}

/** "4", "3 or 5", "2, 4 or 6". */
export function valenceList(valences: readonly number[]): string {
  return valences.length === 1 ? String(valences[0]) : `${valences.slice(0, -1).join(", ")} or ${valences[valences.length - 1]}`;
}

/** What the table says about one atom of a molecule. */
export type TableFinding =
  | { kind: "element"; atom: number; symbol: string }
  | { kind: "charge"; atom: number; name: string }
  | { kind: "valence"; atom: number; name: string; occupied: number; allowed: readonly number[] };

/** The symbol the table knows an OpenChemLib atom by ("H" for D and T), or its own label for any other element. */
function symbolOf(molecule: OCL.Molecule, atom: number): string {
  const number = molecule.getAtomicNo(atom);
  return TABLE.get(number)?.symbol ?? molecule.getAtomLabel(atom);
}

/** An atom's occupied valence: its bond orders (hydrogen atoms of their own included) plus its implicit hydrogens. */
export function occupiedValence(molecule: OCL.Molecule, atom: number): number {
  let occupied = molecule.getImplicitHydrogens(atom);
  for (let index = 0; index < molecule.getAllConnAtoms(atom); index++) occupied += molecule.getConnBondOrder(atom, index);
  return occupied;
}

/**
 * The first atom of a molecule the table refuses (an element or charge it does not list, or a valence it does
 * not allow), or undefined. A bond stored without an order (delocalized: an aromatic bond OpenChemLib did not
 * resolve into single and double bonds) is a valence the table cannot count: that atom is refused too.
 */
export function tableFinding(molecule: OCL.Molecule): TableFinding | undefined {
  molecule.ensureHelperArrays(OCL.Molecule.cHelperNeighbours);
  for (let atom = 0; atom < molecule.getAllAtoms(); atom++) {
    const symbol = symbolOf(molecule, atom);
    const entry = TABLE.get(molecule.getAtomicNo(atom));
    if (!entry) return { kind: "element", atom, symbol };
    const charge = molecule.getAtomCharge(atom);
    const name = chargedName(symbol, charge);
    const allowed = entry.valences.get(charge);
    if (!allowed) return { kind: "charge", atom, name };
    let delocalized = false;
    for (let index = 0; index < molecule.getAllConnAtoms(atom); index++) {
      // The bond as stored, not isDelocalizedBond (which also marks every aromatic bond OpenChemLib gave alternating orders).
      if (molecule.getBondTypeSimple(molecule.getConnBond(atom, index)) === OCL.Molecule.cBondTypeDelocalized) delocalized = true;
    }
    const occupied = occupiedValence(molecule, atom);
    if (delocalized || !allowed.includes(occupied)) return { kind: "valence", atom, name, occupied, allowed };
  }
  return undefined;
}
