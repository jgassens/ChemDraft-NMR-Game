/**
 * The structure Fragments mode predicts and checks: the current piece (assembly.ts), its open valences as hydrogens.
 *
 * Nothing here infers a hydrogen. Every atom carries a fixed total hydrogen count (assembly.ts: the
 * hydrogens it had in its fragment plus one per unit of order of each of its open valences), and the
 * structure is written as a SMILES of bracket atoms ([CH3], [PH], [NH3+], [13CH2], [2H]) with those exact
 * counts and Kekulé bond orders, which OpenChemLib reads exactly as written: no element default valence,
 * no coordinates and no drawn hydrogen atom decide a count. OpenChemLib then writes the molfile the
 * predictor and the identity check are given (readAssembly), so the game's structure and a SMILES of the
 * same molecule are one molecule to every reader.
 *
 * Stereo: none. Fragments mode builds no stereochemistry, so no '/', '\' or '@' is ever written: every
 * double bond and stereocentre reads as unspecified, whatever the drawing's geometry or a fragment's SMILES.
 */
import * as OCL from "openchemlib";
import { normalizedNitroGroups, type ReadMolecule } from "./molecule";

export interface AssembledAtom {
  /** The drawn atom (combinedAtomId of its molecule and atom), so peaks point back at the drawing. */
  id: string;
  element: string;
  charge: number;
  /** Isotope mass number, absent for natural abundance. */
  mass?: number;
  /** The atom's total hydrogen count, exactly. */
  hydrogens: number;
}

export interface AssembledBond {
  a: number;
  b: number;
  /** Kekulé order 1-3. */
  order: number;
}

export interface AssembledGraph {
  atoms: AssembledAtom[];
  bonds: AssembledBond[];
}

const ORDER_SYMBOL = ["", "", "=", "#"];

function chargeText(charge: number): string {
  if (charge === 0) return "";
  const sign = charge > 0 ? "+" : "-";
  return Math.abs(charge) === 1 ? sign : `${sign}${Math.abs(charge)}`;
}

/** Throws for a hydrogen atom that would carry hydrogens of its own (SMILES cannot write one). */
function bracketAtom(atom: AssembledAtom, map: number): string {
  const { hydrogens } = atom;
  if ((atom.element === "H" || atom.element === "D") && hydrogens > 0) throw new Error("A hydrogen atom cannot carry hydrogens of its own.");
  const h = hydrogens === 0 ? "" : hydrogens === 1 ? "H" : `H${hydrogens}`;
  return `[${atom.mass ?? ""}${atom.element}${h}${chargeText(atom.charge)}${map > 0 ? `:${map}` : ""}]`;
}

/**
 * The SMILES of an assembled graph: every atom a bracket atom with its exact hydrogen count and atom map
 * number (graph index + 1) and Kekulé bond orders; no configuration. Throws on an empty graph.
 */
export function assembledSmiles(graph: AssembledGraph): string {
  const count = graph.atoms.length;
  if (count === 0) throw new Error("An empty structure has no SMILES");
  const bondsOf: number[][] = Array.from({ length: count }, () => []);
  graph.bonds.forEach((bond, index) => {
    bondsOf[bond.a].push(index);
    bondsOf[bond.b].push(index);
  });
  // Depth-first order, spanning tree and ring closures.
  let visited = 0;
  const rank = new Array<number>(count).fill(-1);
  const children: { atom: number; bond: number }[][] = Array.from({ length: count }, () => []);
  const closures: { from: number; to: number; bond: number }[] = [];
  const seenBond = new Set<number>();
  const roots: number[] = [];
  const visit = (atom: number) => {
    rank[atom] = visited++;
    for (const index of bondsOf[atom]) {
      if (seenBond.has(index)) continue;
      seenBond.add(index);
      const bond = graph.bonds[index];
      const other = bond.a === atom ? bond.b : bond.a;
      if (rank[other] < 0) {
        children[atom].push({ atom: other, bond: index });
        visit(other);
      } else {
        // A bond back to an atom already written: a ring closure, opened there and closed here.
        closures.push({ from: other, to: atom, bond: index });
      }
    }
  };
  for (let start = 0; start < count; start++) {
    if (rank[start] >= 0) continue;
    roots.push(start);
    visit(start);
  }
  const symbol = (bondIndex: number) => ORDER_SYMBOL[graph.bonds[bondIndex].order];

  // Ring-closure numbers: opened at the earlier atom, closed at the later one.
  const ringNumber = new Map<number, number>();
  const used = new Set<number>();
  const ringText = (n: number) => (n < 10 ? String(n) : `%${n}`);
  let text = "";
  const emit = (atom: number) => {
    text += bracketAtom(graph.atoms[atom], atom + 1);
    for (const closure of closures) {
      if (closure.from === atom) {
        let n = 1;
        while (used.has(n)) n++;
        used.add(n);
        ringNumber.set(closure.bond, n);
        text += symbol(closure.bond) + ringText(n);
      } else if (closure.to === atom) {
        const n = ringNumber.get(closure.bond)!;
        used.delete(n);
        text += ringText(n);
      }
    }
    children[atom].forEach(({ atom: child, bond: bondIndex }, index) => {
      const bond = symbol(bondIndex);
      if (index < children[atom].length - 1) {
        text += "(" + bond;
        emit(child);
        text += ")";
      } else {
        text += bond;
        emit(child);
      }
    });
  };
  roots.forEach((root, index) => {
    if (index > 0) text += ".";
    emit(root);
  });
  return text;
}

const EMPTY = (): OCL.Molecule => new OCL.Molecule(1, 1);

/**
 * The structure of an assembled graph as the game reads it: OpenChemLib's reading of assembledSmiles,
 * written as the molfile the predictor and the identity check are given, with the drawn atom of each
 * structure atom in connection-table order (null for an atom with none).
 */
export function readAssembledGraph(graph: AssembledGraph | null): ReadMolecule {
  if (!graph || graph.atoms.length === 0) return { status: "empty", atomIds: [], molecule: EMPTY() };
  let parsed: OCL.Molecule;
  try {
    parsed = OCL.Molecule.fromSmiles(assembledSmiles(graph));
  } catch (error) {
    return { status: "unreadable", atomIds: [], molecule: EMPTY(), message: (error as Error).message };
  }
  parsed.ensureHelperArrays(OCL.Molecule.cHelperNeighbours);
  const atomIds: (string | null)[] = [];
  for (let atom = 0; atom < parsed.getAllAtoms(); atom++) {
    const map = parsed.getAtomMapNo(atom);
    atomIds.push(map > 0 ? graph.atoms[map - 1]?.id ?? null : null);
    parsed.setAtomMapNo(atom, 0, false);
  }
  // V3000: OpenChemLib's V2000 writer puts an abnormal valence in a field its own reader then misreads
  // (a [PH2] with three carbons comes back as PH0); V3000 carries it exactly.
  const value = parsed.toMolfileV3();
  const molecule = OCL.Molecule.fromMolfile(value);
  // Every atom must read back with exactly its count; anything else is declined, never predicted.
  molecule.ensureHelperArrays(OCL.Molecule.cHelperNeighbours);
  for (let atom = 0; atom < molecule.getAtoms(); atom++) {
    const id = atomIds[atom];
    const expected = graph.atoms.find(entry => entry.id === id);
    const explicit = Array.from({ length: molecule.getAllConnAtoms(atom) }, (_, i) => molecule.getConnAtom(atom, i))
      .filter(other => molecule.getAtomicNo(other) === 1 && molecule.getAtomMass(other) === 0).length;
    if (expected && molecule.getImplicitHydrogens(atom) + explicit !== expected.hydrogens) {
      return { status: "unreadable", atomIds: [], molecule: EMPTY(), message: `The structure could not be written with ${expected.element}'s ${expected.hydrogens} hydrogens.` };
    }
  }
  return { status: "ready", structure: { format: "molfile-v3000", value }, atomIds, molecule };
}

/**
 * A graph with every neutral nitro group N(=O)=O written charge-separated, exactly as the assembly's
 * structureGraph writes a drawn one (normalizedNitroGroups, molecule.ts); hydrogen counts unchanged.
 */
export function withNormalizedNitroGroups(graph: AssembledGraph): AssembledGraph {
  const names = ["single", "double", "triple"] as const;
  const { atoms, bonds } = normalizedNitroGroups(
    graph.atoms.map((atom, index) => ({ id: String(index), element: atom.element, formalCharge: atom.charge, x: 0, y: 0 })),
    graph.bonds.map((bond, index) => ({ id: `b${index}`, fromAtomId: String(bond.a), toAtomId: String(bond.b), order: names[Math.min(3, Math.max(1, bond.order)) - 1] }))
  );
  return {
    atoms: graph.atoms.map((atom, index) => ({ ...atom, charge: atoms[index].formalCharge ?? 0 })),
    bonds: graph.bonds.map((bond, index) => ({ ...bond, order: bonds[index].order === "double" ? 2 : bonds[index].order === "triple" ? 3 : 1 }))
  };
}
