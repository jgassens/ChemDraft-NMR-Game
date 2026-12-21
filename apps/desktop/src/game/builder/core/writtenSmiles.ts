/**
 * A pasted SMILES as WRITTEN, read without OpenChemLib, as a full graph: atoms (element, aromatic or not, charge,
 * stated mass, hydrogens written or implied) and bonds (the order written, or the one implied). The Problem
 * Setter's SMILES paste compares OpenChemLib's reading, and the game's reading of the drawing that landed, with this
 * graph under an atom mapping (compareGraphs), so that a structure OpenChemLib normalizes or rewrites while parsing
 * (a nitro group given charges, a hydrogen added, a branch moved to another carbon) cannot "verify" against itself.
 *
 * The subset read here is deliberately small: organic-subset atoms (B C N O P S F Cl Br I, aromatic b c n o p s,
 * and '*'), bracket atoms without stereo ([13CH3], [N+], [O-], [nH], [2H], [D], [T], an atom map), bonds - = # :,
 * branches and ring closures (digits and %nn). It is strict: a branch opens on an atom (after an optional bond
 * symbol), so C()C, C((C)) and C(=) are refused, as is a branch that opens on a ring closure ("C(1)CC1"), ':'
 * unless both ends are written aromatic, and any line longer than MAX_WRITTEN_LINE_CHARS. A ring closure straight
 * after a branch closes belongs to the atom the branch hangs from (C(C)1CC1 is methylcyclopropane), as most readers
 * take it. Stereo marks ('/', '\', '@'), '.',
 * '$' and anything else make the line unreadable here; the importer refuses stereo and several parts before this
 * runs, with their own messages.
 *
 * Bonds: '-' single, '=' double, '#' triple, ':' aromatic, exactly as written. A bond with no symbol is aromatic
 * between two aromatic atoms in a ring, and single otherwise (so the bond joining the two rings of biphenyl,
 * c1ccccc1c1ccccc1, is single, as OpenChemLib and every reader take it). An atom written aromatic must lie on a
 * ring: c:c, c#n and the c:c tail of c1ccccc1:c:c are refused (writtenGraph), never read as ethene, hydrogen
 * cyanide or styrene.
 *
 * Hydrogens come from the text and the Problem Setter's valence table (valenceTable.ts), after the aromatic bonds
 * are given alternating single and double bonds (a Kekulé assignment that keeps every explicit bond as written):
 * - an aromatic atom takes one ring double bond when it has no '=' or '#' of its own and the table allows it
 *   (organic subset: c, n and p with two bonds do; o and s, and n with three bonds, do not; a bracket atom does when
 *   its written hydrogens and bonds fall one short of a valence the table allows its charge, as [nH+] and [o+] do);
 * - those atoms must be matched in pairs along aromatic bonds; when they cannot be (c1cccc1, c1-c-c-c-c-c-1, a
 *   pyrrole nitrogen written without its H), the line is refused before OpenChemLib reads it;
 * - a bracket atom then has exactly the hydrogens written; an organic-subset atom as many as bring its bonds up to
 *   the table's lowest valence that is not below them (none when its bonds exceed every one: hydrogens -1, which
 *   no reading has).
 * A plain hydrogen atom of its own ([H]) bonded by a single bond to one atom that is not a hydrogen is counted on
 * that atom, on both sides of the comparison; D and T stay atoms of their own.
 */
import * as OCL from "openchemlib";
import { TABLE_ATOMIC_NUMBER, tableValences } from "./valenceTable";

/** The longest pasted line read at all: a longer one is refused before it is tokenized. */
export const MAX_WRITTEN_LINE_CHARS = 2000;

/** One atom as written. */
export interface WrittenAtom {
  /** The element symbol, capitalized ("C", "Cl", "N"); "H" for D and T; what was written for anything else ("Se", "*"). */
  symbol: string;
  /** Written in lowercase (aromatic). */
  aromatic: boolean;
  /** Written in brackets. */
  bracket: boolean;
  /** The formal charge written (0 outside brackets). */
  charge: number;
  /** The mass written (0 when none is stated): [13C] 13, [2H] and [D] 2, [3H] and [T] 3. */
  mass: number;
  /** The hydrogens a bracket atom states ([CH3] 3, [N+] 0); undefined outside brackets. */
  hydrogens: number | undefined;
  /** The atom as written. */
  text: string;
}

export type WrittenBondSymbol = "-" | "=" | "#" | ":";

export interface WrittenBond {
  from: number;
  to: number;
  /** The bond symbol written, or undefined when none was. */
  symbol: WrittenBondSymbol | undefined;
}

export interface WrittenSmiles {
  atoms: WrittenAtom[];
  bonds: WrittenBond[];
}

const BRACKET = /^(\d+)?(Cl|Br|se|as|[A-Z][a-z]?|[bcnops]|\*)(H\d*)?(\+\d+|-\d+|\++|-+)?(?::\d+)?$/;
const ORGANIC = new Set(["B", "C", "N", "O", "P", "S", "F", "I", "b", "c", "n", "o", "p", "s", "*"]);

/** Whether a written atom is a hydrogen (H, D or T, any mass). */
export const isWrittenHydrogen = (atom: WrittenAtom) => atom.symbol === "H";

function chargeOf(text: string | undefined): number {
  if (!text) return 0;
  const sign = text[0] === "+" ? 1 : -1;
  if (/^[+-]\d+$/.test(text)) return sign * Number(text.slice(1));
  return sign * text.length;
}

/** A bracket atom's inside, or undefined when it is outside the subset. */
function bracketAtom(inner: string): WrittenAtom | undefined {
  const match = BRACKET.exec(inner);
  if (!match) return undefined;
  const [, isotope, written, hydrogens, charge] = match;
  let symbol = written!;
  let mass = isotope === undefined ? 0 : Number(isotope);
  if (symbol === "D" || symbol === "T") {
    if (isotope !== undefined) return undefined;
    mass = symbol === "D" ? 2 : 3;
    symbol = "H";
  }
  const aromatic = /^[a-z]/.test(symbol);
  return {
    symbol: aromatic ? symbol[0]!.toUpperCase() + symbol.slice(1) : symbol,
    aromatic,
    bracket: true,
    charge: chargeOf(charge),
    mass,
    hydrogens: hydrogens === undefined ? 0 : hydrogens.length === 1 ? 1 : Number(hydrogens.slice(1)),
    text: `[${inner}]`
  };
}

/**
 * The atoms of a SMILES as written, counted without reading anything else: linear and cheap, so a line's size is
 * judged before any parser sees it. Every hydrogen spelling ([H], [2H], [3H], [D], [T], and a bare D or T) counts
 * as a hydrogen, not a heavy atom.
 */
export function countWrittenAtoms(smiles: string): { all: number; heavy: number } {
  let all = 0;
  let heavy = 0;
  for (let at = 0; at < smiles.length;) {
    const char = smiles[at]!;
    let hydrogen = false;
    let atom = true;
    if (char === "[") {
      const close = smiles.indexOf("]", at);
      const inner = smiles.slice(at + 1, close < 0 ? undefined : close);
      hydrogen = /^\d*[HDT](?![a-z])/.test(inner);
      at = close < 0 ? smiles.length : close + 1;
    } else if ((char === "C" && smiles[at + 1] === "l") || (char === "B" && smiles[at + 1] === "r")) {
      at += 2;
    } else if (ORGANIC.has(char)) {
      at += 1;
    } else if (char === "D" || char === "T" || char === "H") {
      hydrogen = true;
      at += 1;
    } else {
      atom = false;
      at += 1;
    }
    if (!atom) continue;
    all++;
    if (!hydrogen) heavy++;
  }
  return { all, heavy };
}

/**
 * A SMILES read as written (see the module comment), or undefined when it is outside the subset or malformed:
 * longer than MAX_WRITTEN_LINE_CHARS, an empty or unbalanced branch, a branch that does not open on an atom, a
 * dangling bond, an unclosed ring, ':' between atoms not both written aromatic, or a bond written twice. A ring
 * closure after a branch closes is the restored atom's (C(C)1CC1).
 */
export function readWrittenSmiles(smiles: string): WrittenSmiles | undefined {
  if (smiles.length === 0 || smiles.length > MAX_WRITTEN_LINE_CHARS) return undefined;
  const atoms: WrittenAtom[] = [];
  const bonds: WrittenBond[] = [];
  const joined = new Set<string>();
  const branches: number[] = [];
  const rings = new Map<number, { atom: number; bond: WrittenBondSymbol | undefined }>();
  let previous: number | undefined;
  let bond: WrittenBondSymbol | undefined;
  // A branch was just opened: an atom must come next, after at most one bond symbol.
  let branchOpen = false;
  const join = (from: number, to: number, symbol: WrittenBondSymbol | undefined): boolean => {
    const key = from < to ? `${from},${to}` : `${to},${from}`;
    if (from === to || joined.has(key)) return false;
    if (symbol === ":" && !(atoms[from]!.aromatic && atoms[to]!.aromatic)) return false;
    joined.add(key);
    bonds.push({ from, to, symbol });
    return true;
  };
  for (let at = 0; at < smiles.length;) {
    const char = smiles[at]!;
    if (char === "(") {
      if (previous === undefined || bond !== undefined || branchOpen) return undefined;
      branches.push(previous);
      branchOpen = true;
      at++;
      continue;
    }
    if (char === ")") {
      if (branches.length === 0 || bond !== undefined || branchOpen) return undefined;
      // Every branch holds an atom (a branch opens on one), so the atom restored here may take a ring closure next.
      previous = branches.pop();
      at++;
      continue;
    }
    if (char === "-" || char === "=" || char === "#" || char === ":") {
      if (previous === undefined || bond !== undefined) return undefined;
      bond = char;
      at++;
      continue;
    }
    if ((char >= "0" && char <= "9") || char === "%") {
      if (previous === undefined || branchOpen) return undefined;
      let number: number;
      if (char === "%") {
        const first = smiles[at + 1];
        const second = smiles[at + 2];
        if (first === undefined || second === undefined || !/\d/.test(first) || !/\d/.test(second)) return undefined;
        number = Number(first + second);
        at += 3;
      } else {
        number = Number(char);
        at++;
      }
      const open = rings.get(number);
      if (open) {
        if (open.bond !== undefined && bond !== undefined && open.bond !== bond) return undefined;
        if (!join(open.atom, previous, bond ?? open.bond)) return undefined;
        rings.delete(number);
      } else {
        rings.set(number, { atom: previous, bond });
      }
      bond = undefined;
      continue;
    }
    let atom: WrittenAtom | undefined;
    if (char === "[") {
      const close = smiles.indexOf("]", at);
      if (close < 0) return undefined;
      atom = bracketAtom(smiles.slice(at + 1, close));
      at = close + 1;
    } else if ((char === "C" && smiles[at + 1] === "l") || (char === "B" && smiles[at + 1] === "r")) {
      atom = { symbol: smiles.slice(at, at + 2), aromatic: false, bracket: false, charge: 0, mass: 0, hydrogens: undefined, text: smiles.slice(at, at + 2) };
      at += 2;
    } else if (ORGANIC.has(char)) {
      const aromatic = char >= "a" && char <= "z";
      atom = { symbol: char.toUpperCase(), aromatic, bracket: false, charge: 0, mass: 0, hydrogens: undefined, text: char };
      at++;
    }
    if (!atom) return undefined;
    const index = atoms.push(atom) - 1;
    if (previous !== undefined) {
      if (!join(previous, index, bond)) return undefined;
    } else if (bond !== undefined) {
      return undefined;
    }
    bond = undefined;
    branchOpen = false;
    previous = index;
  }
  if (atoms.length === 0 || branches.length > 0 || rings.size > 0 || bond !== undefined || branchOpen) return undefined;
  return { atoms, bonds };
}

/** The (element, formal charge) of every charged atom as written, as sorted keys ("N+1", "O-1"). */
export function writtenCharges(written: WrittenSmiles): string[] {
  return written.atoms.filter(atom => atom.charge !== 0).map(atom => `${atom.symbol}${atom.charge > 0 ? "+" : ""}${atom.charge}`).sort();
}

/** The same keys for a molecule as OpenChemLib holds it (D and T are H). */
export function moleculeCharges(molecule: OCL.Molecule): string[] {
  const keys: string[] = [];
  for (let atom = 0; atom < molecule.getAllAtoms(); atom++) {
    const charge = molecule.getAtomCharge(atom);
    if (charge !== 0) keys.push(`${atomSymbol(molecule, atom)}${charge > 0 ? "+" : ""}${charge}`);
  }
  return keys.sort();
}

/** An OpenChemLib atom's element symbol, "H" for D and T. */
export function atomSymbol(molecule: OCL.Molecule, atom: number): string {
  return molecule.getAtomicNo(atom) === 1 ? "H" : molecule.getAtomLabel(atom);
}

/** One atom of a graph that is compared (compareGraphs). */
export interface GraphAtom {
  symbol: string;
  charge: number;
  /** 0 when no mass is stated. */
  mass: number;
  /** Implicit hydrogens plus plain hydrogen atoms counted on this atom; -1 when the text allows it none. */
  hydrogens: number;
  aromatic: boolean;
  /** The atom's index where it came from: the written atom, or OpenChemLib's atom. */
  source: number;
}

/**
 * One bond of a graph that is compared: its order (a written aromatic bond's from the Kekulé assignment), its
 * aromaticity, and whether it lies on a ring.
 */
export interface GraphBond {
  a: number;
  b: number;
  order: number;
  aromatic: boolean;
  ring: boolean;
}

export interface ComparedGraph {
  atoms: GraphAtom[];
  bonds: GraphBond[];
}

/**
 * The written graph, or why there is none: an atom written aromatic that is on no ring ("aromaticOutsideRing": c:c,
 * c#n, the c:c tail of c1ccccc1:c:c), no Kekulé assignment ("kekule"), or it could not be found quickly
 * ("tooComplex").
 */
export type WrittenGraphResult =
  | { status: "graph"; graph: ComparedGraph }
  | { status: "aromaticOutsideRing"; atom: number }
  | { status: "kekule" }
  | { status: "tooComplex" };

/** The most steps the Kekulé search and the mapping search may take each before the line is refused as too complex. */
export const MAX_SEARCH_STEPS = 200_000;

class SearchTooLong extends Error {}

/** The bonds that lie on a ring (every bond that is not a bridge), by index. */
function ringBonds(count: number, bonds: readonly { from: number; to: number }[]): Set<number> {
  const adjacent: { to: number; bond: number }[][] = Array.from({ length: count }, () => []);
  bonds.forEach((bond, index) => {
    adjacent[bond.from]!.push({ to: bond.to, bond: index });
    adjacent[bond.to]!.push({ to: bond.from, bond: index });
  });
  const order = new Array<number>(count).fill(-1);
  const low = new Array<number>(count).fill(0);
  const bridges = new Set<number>();
  let time = 0;
  for (let root = 0; root < count; root++) {
    if (order[root] !== -1) continue;
    // Iterative depth-first search: (atom, the bond it was reached by, the next neighbour to look at).
    const stack: [number, number, number][] = [[root, -1, 0]];
    order[root] = low[root] = time++;
    while (stack.length > 0) {
      const frame = stack[stack.length - 1]!;
      const [atom, via] = frame;
      const next = adjacent[atom]![frame[2]++];
      if (next) {
        if (next.bond === via) continue;
        if (order[next.to] === -1) {
          order[next.to] = low[next.to] = time++;
          stack.push([next.to, next.bond, 0]);
        } else {
          low[atom] = Math.min(low[atom]!, order[next.to]!);
        }
        continue;
      }
      stack.pop();
      const parent = stack[stack.length - 1];
      if (parent) {
        low[parent[0]] = Math.min(low[parent[0]]!, low[atom]!);
        if (low[atom]! > order[parent[0]]!) bridges.add(via);
      }
    }
  }
  return new Set(bonds.map((_, index) => index).filter(index => !bridges.has(index)));
}

/**
 * A perfect matching of the atoms that need a ring double bond, along aromatic bonds whose two ends both need one:
 * the bonds made double, undefined when there is none. Most-constrained atom first; bounded by `maxSteps`.
 */
function kekuleDoubleBonds(needs: readonly boolean[], adjacent: readonly { to: number; bond: number }[][], maxSteps: number): Set<number> | undefined {
  const partner = needs.map(() => -1);
  const doubles = new Set<number>();
  let steps = 0;
  const solve = (): boolean => {
    let chosen = -1;
    let fewest = Infinity;
    for (let atom = 0; atom < needs.length; atom++) {
      if (!needs[atom] || partner[atom] !== -1) continue;
      const free = adjacent[atom]!.filter(next => needs[next.to] && partner[next.to] === -1).length;
      if (free < fewest) {
        fewest = free;
        chosen = atom;
      }
    }
    if (chosen === -1) return true;
    if (fewest === 0) return false;
    for (const next of adjacent[chosen]!) {
      if (!needs[next.to] || partner[next.to] !== -1) continue;
      if (++steps > maxSteps) throw new SearchTooLong();
      partner[chosen] = next.to;
      partner[next.to] = chosen;
      doubles.add(next.bond);
      if (solve()) return true;
      partner[chosen] = -1;
      partner[next.to] = -1;
      doubles.delete(next.bond);
    }
    return false;
  };
  return solve() ? doubles : undefined;
}

/** Whether a written atom is a plain hydrogen of its own ([H]), bonded once, by a single bond, to an atom that is not a hydrogen. */
function foldedHydrogen(written: WrittenSmiles, atom: number, neighbours: readonly { to: number; order: number; aromatic: boolean }[][]): boolean {
  const entry = written.atoms[atom]!;
  if (!isWrittenHydrogen(entry) || entry.mass !== 0 || entry.charge !== 0 || (entry.hydrogens ?? 0) !== 0) return false;
  const mine = neighbours[atom]!;
  return mine.length === 1 && !isWrittenHydrogen(written.atoms[mine[0]!.to]!) && mine[0]!.order === 1 && !mine[0]!.aromatic;
}

/** The graph the text writes (see the module comment). */
export function writtenGraph(written: WrittenSmiles, maxSteps = MAX_SEARCH_STEPS): WrittenGraphResult {
  const count = written.atoms.length;
  const inRing = ringBonds(count, written.bonds);
  // Aromaticity is a property of rings: an atom written aromatic on no ring bond (c:c, c#n) is refused before any
  // Kekulé assignment, which would otherwise make c:c ethene and c#n hydrogen cyanide.
  const ringAtoms = new Set<number>();
  for (const bond of inRing) {
    ringAtoms.add(written.bonds[bond]!.from);
    ringAtoms.add(written.bonds[bond]!.to);
  }
  const outside = written.atoms.findIndex((atom, index) => atom.aromatic && !ringAtoms.has(index));
  if (outside >= 0) return { status: "aromaticOutsideRing", atom: outside };
  // Each bond's kind as written or implied.
  const kinds = written.bonds.map((bond, index) => {
    if (bond.symbol === "=") return { order: 2, aromatic: false };
    if (bond.symbol === "#") return { order: 3, aromatic: false };
    if (bond.symbol === "-") return { order: 1, aromatic: false };
    if (bond.symbol === ":") return { order: 1, aromatic: true };
    const bothAromatic = written.atoms[bond.from]!.aromatic && written.atoms[bond.to]!.aromatic;
    return { order: 1, aromatic: bothAromatic && inRing.has(index) };
  });
  const aromaticAdjacent: { to: number; bond: number }[][] = written.atoms.map(() => []);
  const singles = written.atoms.map(() => 0);
  const ownMultiple = written.atoms.map(() => false);
  written.bonds.forEach((bond, index) => {
    const kind = kinds[index]!;
    for (const [atom, other] of [[bond.from, bond.to], [bond.to, bond.from]] as const) {
      singles[atom]! += kind.aromatic ? 1 : kind.order;
      if (kind.aromatic) aromaticAdjacent[atom]!.push({ to: other, bond: index });
      else if (kind.order > 1) ownMultiple[atom] = true;
    }
  });
  // Which aromatic atoms take a ring double bond.
  const needs = written.atoms.map((atom, index) => {
    if (!atom.aromatic || ownMultiple[index]) return false;
    if (atom.bracket) {
      const allowed = tableValences(atom.symbol, atom.charge);
      const base = singles[index]! + (atom.hydrogens ?? 0);
      return allowed !== undefined && !allowed.includes(base) && allowed.includes(base + 1);
    }
    const valences = tableValences(atom.symbol, 0);
    return valences !== undefined && valences[0]! - singles[index]! - 1 >= 0;
  });
  let doubles: Set<number> | undefined;
  try {
    doubles = kekuleDoubleBonds(needs, aromaticAdjacent, maxSteps);
  } catch (error) {
    if (error instanceof SearchTooLong) return { status: "tooComplex" };
    throw error;
  }
  if (!doubles) return { status: "kekule" };
  const orders = kinds.map((kind, index) => (kind.aromatic ? (doubles!.has(index) ? 2 : 1) : kind.order));
  const neighbours: { to: number; order: number; aromatic: boolean }[][] = written.atoms.map(() => []);
  const sums = written.atoms.map(() => 0);
  written.bonds.forEach((bond, index) => {
    const entry = { order: orders[index]!, aromatic: kinds[index]!.aromatic };
    neighbours[bond.from]!.push({ to: bond.to, ...entry });
    neighbours[bond.to]!.push({ to: bond.from, ...entry });
    sums[bond.from]! += orders[index]!;
    sums[bond.to]! += orders[index]!;
  });
  const folded = written.atoms.map((_, atom) => foldedHydrogen(written, atom, neighbours));
  const node = new Array<number>(count).fill(-1);
  const atoms: GraphAtom[] = [];
  written.atoms.forEach((atom, index) => {
    if (folded[index]) return;
    let hydrogens: number;
    if (atom.hydrogens !== undefined) {
      hydrogens = atom.hydrogens;
    } else {
      const valence = (tableValences(atom.symbol, 0) ?? []).find(value => value >= sums[index]!);
      hydrogens = valence === undefined ? -1 : valence - sums[index]!;
    }
    const foldedHere = neighbours[index]!.filter(next => folded[next.to]).length;
    node[index] = atoms.push({
      symbol: atom.symbol, charge: atom.charge, mass: atom.mass, hydrogens: hydrogens < 0 ? -1 : hydrogens + foldedHere,
      aromatic: atom.aromatic, source: index
    }) - 1;
  });
  const bonds: GraphBond[] = [];
  written.bonds.forEach((bond, index) => {
    if (folded[bond.from] || folded[bond.to]) return;
    bonds.push({ a: node[bond.from]!, b: node[bond.to]!, order: orders[index]!, aromatic: kinds[index]!.aromatic, ring: inRing.has(index) });
  });
  return { status: "graph", graph: { atoms, bonds } };
}

/**
 * A molecule's graph as OpenChemLib holds it: every atom but the plain hydrogen atoms bonded by a single bond to
 * one atom that is not a hydrogen (those are counted on that atom), with OpenChemLib's aromaticity for atoms and
 * bonds and its bond orders.
 */
export function moleculeGraph(molecule: OCL.Molecule): ComparedGraph {
  molecule.ensureHelperArrays(OCL.Molecule.cHelperRings);
  const count = molecule.getAllAtoms();
  const plainHydrogen = (atom: number) => molecule.getAtomicNo(atom) === 1 && molecule.getAtomMass(atom) === 0 && molecule.getAtomCharge(atom) === 0;
  const folded = (atom: number) => plainHydrogen(atom) && molecule.getAllConnAtoms(atom) === 1 &&
    molecule.getAtomicNo(molecule.getConnAtom(atom, 0)) !== 1 && molecule.getConnBondOrder(atom, 0) === 1;
  const node = new Array<number>(count).fill(-1);
  const atoms: GraphAtom[] = [];
  for (let atom = 0; atom < count; atom++) {
    if (folded(atom)) continue;
    let foldedHere = 0;
    for (let index = 0; index < molecule.getAllConnAtoms(atom); index++) if (folded(molecule.getConnAtom(atom, index))) foldedHere++;
    node[atom] = atoms.push({
      symbol: atomSymbol(molecule, atom), charge: molecule.getAtomCharge(atom), mass: molecule.getAtomMass(atom),
      hydrogens: molecule.getImplicitHydrogens(atom) + foldedHere, aromatic: molecule.isAromaticAtom(atom), source: atom
    }) - 1;
  }
  const bonds: GraphBond[] = [];
  for (let bond = 0; bond < molecule.getAllBonds(); bond++) {
    const a = molecule.getBondAtom(0, bond);
    const b = molecule.getBondAtom(1, bond);
    if (node[a] === -1 || node[b] === -1) continue;
    const delocalized = molecule.getBondTypeSimple(bond) === OCL.Molecule.cBondTypeDelocalized;
    // A bond stored without an order has none to compare (order 0): it never matches a written bond.
    bonds.push({
      a: node[a]!, b: node[b]!, order: delocalized ? 0 : molecule.getBondOrder(bond), aromatic: molecule.isAromaticBond(bond),
      ring: molecule.isRingBond(bond)
    });
  }
  return { atoms, bonds };
}

/** How a reading compares with the written graph. */
export type GraphComparison = "same" | "hydrogenIsotope" | "differs" | "tooComplex";

/**
 * How aromaticity is compared. "kekule" (the default, and what decides a paste): aromaticity flags are not compared,
 * because they are OpenChemLib's perception rather than chemistry (it holds 2-pyridone, written O=c1cccc[nH]1, as a
 * ring of plain single and double bonds); the bonds themselves must match an allowed Kekulé assignment of the
 * written graph. "strict" also requires an atom or bond written aromatic to land aromatic (kept for tests).
 */
export type AromaticRule = "strict" | "kekule";

/** A written atom may land aromatic or not, unless it was written aromatic under the "strict" rule. */
const atomFits = (written: GraphAtom, landed: GraphAtom, rule: AromaticRule) => rule === "kekule" || !written.aromatic || landed.aromatic;

/**
 * A written bond and a landed one.
 * - A written single, double or triple bond must land with that order, or inside a ring OpenChemLib holds aromatic
 *   (a Kekulé spelling of an aromatic ring, its double bonds perhaps placed the other way round).
 * - A written aromatic bond must land aromatic ("strict"), or ("kekule") land as a single or double bond (order 1
 *   or 2; a bond stored without an order, 0, never fits) when it is a ring bond between two atoms written aromatic.
 *   A written aromatic bond is always between two atoms written aromatic (readWrittenSmiles refuses ':' otherwise,
 *   and an unwritten bond is aromatic only between two), and writtenGraph refuses an aromatic atom on no ring; a
 *   ':' written between two rings (c1ccccc1:c1ccccc1) is not a ring bond, so it gets no relaxation. Every atom's bond-order sum and hydrogens are compared
 *   too (the atom keys), and a written aromatic atom's sum is its other bonds plus one ring double bond when it
 *   takes one (writtenGraph) and plus none when it does not. So the landed double bonds among the written aromatic
 *   bonds are exactly one at each atom that takes a ring double bond and none elsewhere: a perfect matching of those
 *   atoms along aromatic bonds, which is an allowed Kekulé assignment of the written graph, whichever one OpenChemLib
 *   chose.
 */
const bondFits = (written: GraphBond, landed: GraphBond, rule: AromaticRule) => {
  if (!written.aromatic) return landed.aromatic || written.order === landed.order;
  return landed.aromatic || (rule === "kekule" && written.ring && (landed.order === 1 || landed.order === 2));
};

interface Indexed {
  graph: ComparedGraph;
  neighbours: { to: number; bond: GraphBond }[][];
  keys: string[];
}

function indexed(graph: ComparedGraph): Indexed {
  const neighbours: { to: number; bond: GraphBond }[][] = graph.atoms.map(() => []);
  const sums = graph.atoms.map(() => 0);
  for (const bond of graph.bonds) {
    neighbours[bond.a]!.push({ to: bond.b, bond });
    neighbours[bond.b]!.push({ to: bond.a, bond });
    sums[bond.a]! += bond.order;
    sums[bond.b]! += bond.order;
  }
  // Every property an atom must keep: element, charge, mass, hydrogens, neighbours and the sum of its bond orders.
  const keys = graph.atoms.map((atom, index) =>
    `${atom.symbol} q${atom.charge} m${atom.mass} h${atom.hydrogens} d${neighbours[index]!.length} s${sums[index]}`);
  return { graph, neighbours, keys };
}

const dTCount = (graph: ComparedGraph) => graph.atoms.filter(atom => atom.symbol === "H" && (atom.mass === 2 || atom.mass === 3)).length;
const massKeys = (graph: ComparedGraph) => graph.atoms.filter(atom => atom.mass !== 0).map(atom => `${atom.symbol}${atom.mass}`).sort().join();

/** Whether `map` (written atom → landed atom) maps every atom and bond of `written` onto a fitting one of `landed`. */
function verifies(written: Indexed, landed: Indexed, map: readonly number[], rule: AromaticRule): boolean {
  if (new Set(map).size !== map.length) return false;
  for (let atom = 0; atom < map.length; atom++) {
    const image = map[atom]!;
    if (image < 0 || image >= landed.keys.length || written.keys[atom] !== landed.keys[image]) return false;
    if (!atomFits(written.graph.atoms[atom]!, landed.graph.atoms[image]!, rule)) return false;
  }
  for (const bond of written.graph.bonds) {
    const match = landed.neighbours[map[bond.a]!]!.find(next => next.to === map[bond.b]);
    if (!match || !bondFits(bond, match.bond, rule)) return false;
  }
  return true;
}

/** Colour refinement of both graphs together: atoms keep the same colour only while their neighbourhoods do. */
function refinedColours(written: Indexed, landed: Indexed): { written: number[]; landed: number[] } | undefined {
  const names = new Map<string, number>();
  const name = (key: string) => {
    let known = names.get(key);
    if (known === undefined) names.set(key, known = names.size);
    return known;
  };
  let colours = { written: written.keys.map(name), landed: landed.keys.map(name) };
  const histogram = (values: number[]) => [...values].sort((x, y) => x - y).join();
  let classes = new Set([...colours.written, ...colours.landed]).size;
  for (let round = 0; round <= written.keys.length; round++) {
    if (histogram(colours.written) !== histogram(colours.landed)) return undefined;
    names.clear();
    const next = (side: Indexed, own: number[]) => own.map((colour, atom) =>
      name(`${colour}|${side.neighbours[atom]!.map(entry => own[entry.to]!).sort((x, y) => x - y).join(",")}`));
    const refined = { written: next(written, colours.written), landed: next(landed, colours.landed) };
    const refinedClasses = new Set([...refined.written, ...refined.landed]).size;
    colours = refined;
    if (refinedClasses === classes) break;
    classes = refinedClasses;
  }
  return histogram(colours.written) === histogram(colours.landed) ? colours : undefined;
}

/**
 * Whether a reading (`landed`: OpenChemLib's reading of the line, or the game's reading of the drawing that landed)
 * is the graph the text writes, under an atom mapping that keeps every atom's element, charge, mass, hydrogens,
 * neighbours and bond-order sum, and every bond's adjacency and order: a written aromatic ring's bonds must be an
 * allowed Kekulé assignment of it (bondFits). Aromaticity flags alone never make a difference under the default
 * "kekule" rule: a ring written aromatic that OpenChemLib holds as plain single and double bonds (2-pyridone,
 * caffeine's six-membered ring) is the same molecule. `aromatic: "strict"` also compares the flags.
 * - "hydrogenIsotope": the stated masses differ and the reading has fewer D or T atoms than written;
 * - "differs": any other difference;
 * - "tooComplex": the mapping search did not finish within `maxSteps`;
 * - "same".
 * `orderCertain` says the reading keeps the written atom order (atom i is written atom i); that mapping is tried
 * first and the search runs only when it does not fit.
 */
export function compareGraphs(written: ComparedGraph, landed: ComparedGraph,
  options: { orderCertain?: boolean; maxSteps?: number; aromatic?: AromaticRule } = {}): GraphComparison {
  const rule = options.aromatic ?? "kekule";
  if (massKeys(written) !== massKeys(landed)) return dTCount(landed) < dTCount(written) ? "hydrogenIsotope" : "differs";
  if (written.atoms.length !== landed.atoms.length || written.bonds.length !== landed.bonds.length) return "differs";
  const left = indexed(written);
  const right = indexed(landed);
  if (options.orderCertain && verifies(left, right, written.atoms.map((_, atom) => atom), rule)) return "same";
  const colours = refinedColours(left, right);
  if (!colours) return "differs";
  const count = written.atoms.length;
  // Visit the written atoms breadth first from one of the rarest colour, so each (after the first of a part) has a
  // neighbour already mapped and its candidates are that neighbour's image's neighbours.
  const frequency = new Map<number, number>();
  for (const colour of colours.written) frequency.set(colour, (frequency.get(colour) ?? 0) + 1);
  const order: number[] = [];
  const parent: number[] = new Array(count).fill(-1);
  const seen = new Array<boolean>(count).fill(false);
  while (order.length < count) {
    let root = -1;
    for (let atom = 0; atom < count; atom++) {
      if (!seen[atom] && (root === -1 || frequency.get(colours.written[atom]!)! < frequency.get(colours.written[root]!)!)) root = atom;
    }
    seen[root] = true;
    const queue = [root];
    for (let head = 0; head < queue.length; head++) {
      const atom = queue[head]!;
      order.push(atom);
      for (const next of left.neighbours[atom]!) {
        if (seen[next.to]) continue;
        seen[next.to] = true;
        parent[next.to] = atom;
        queue.push(next.to);
      }
    }
  }
  const map = new Array<number>(count).fill(-1);
  const used = new Array<boolean>(count).fill(false);
  const maxSteps = options.maxSteps ?? MAX_SEARCH_STEPS;
  let steps = 0;
  const fits = (atom: number, image: number): boolean => {
    if (used[image] || colours.written[atom] !== colours.landed[image]) return false;
    if (!atomFits(written.atoms[atom]!, landed.atoms[image]!, rule)) return false;
    let mappedNeighbours = 0;
    for (const next of left.neighbours[atom]!) {
      const target = map[next.to]!;
      if (target < 0) continue;
      mappedNeighbours++;
      const match = right.neighbours[image]!.find(entry => entry.to === target);
      if (!match || !bondFits(next.bond, match.bond, rule)) return false;
    }
    // No bond in the reading between this image and an image whose written atom it is not bonded to.
    return right.neighbours[image]!.filter(entry => used[entry.to]).length === mappedNeighbours;
  };
  const search = (depth: number): boolean => {
    if (depth === count) return true;
    const atom = order[depth]!;
    const candidates = parent[atom]! >= 0 ? right.neighbours[map[parent[atom]!]!]!.map(entry => entry.to) : landed.atoms.map((_, index) => index);
    for (const image of candidates) {
      if (++steps > maxSteps) throw new SearchTooLong();
      if (!fits(atom, image)) continue;
      map[atom] = image;
      used[image] = true;
      if (search(depth + 1)) return true;
      map[atom] = -1;
      used[image] = false;
    }
    return false;
  };
  try {
    return search(0) ? "same" : "differs";
  } catch (error) {
    if (error instanceof SearchTooLong) return "tooComplex";
    throw error;
  }
}

/** The written D and T atoms (hydrogens with a stated mass of 2 or 3). */
export function writtenHydrogenIsotopes(written: WrittenSmiles): number {
  return written.atoms.filter(atom => isWrittenHydrogen(atom) && (atom.mass === 2 || atom.mass === 3)).length;
}

/** The D and T atoms of a molecule. */
export function moleculeHydrogenIsotopes(molecule: OCL.Molecule): number {
  let count = 0;
  for (let atom = 0; atom < molecule.getAllAtoms(); atom++) {
    const mass = molecule.getAtomMass(atom);
    if (molecule.getAtomicNo(atom) === 1 && (mass === 2 || mass === 3)) count++;
  }
  return count;
}

/** Whether every written element is in the Problem Setter's table; the first that is not, else undefined. */
export function unknownWrittenElement(written: WrittenSmiles): string | undefined {
  return written.atoms.find(atom => !TABLE_ATOMIC_NUMBER.has(atom.symbol))?.symbol;
}
