/**
 * A pasted SMILES as WRITTEN, read without OpenChemLib: its atoms (element, aromatic or not, charge, stated mass,
 * stated hydrogens) and bonds, and what each atom must be when the molecule lands on the canvas. The Problem
 * Setter's SMILES paste compares OpenChemLib's reading, and the game's reading of the drawing, against this, so
 * that a structure OpenChemLib normalizes while parsing (a nitro group given charges, a hydrogen added) cannot
 * "verify" against itself.
 *
 * The subset read here is deliberately small: organic-subset atoms (B C N O P S F Cl Br I, aromatic b c n o p s,
 * and '*'), bracket atoms without stereo ([13CH3], [N+], [O-], [nH], [2H], [D], [T], an atom map), bonds - = # :,
 * branches and ring closures (digits and %nn). Stereo marks ('/', '\', '@'), '.', '$' and anything else make the
 * line unreadable here; the importer refuses stereo and several parts before this runs, with their own messages.
 *
 * The expected hydrogens of each atom come from the text and the Problem Setter's valence table (valenceTable.ts):
 * a bracket atom has exactly the hydrogens written; an organic-subset atom has as many as bring its bonds up to
 * the table's lowest valence that is not below them (none when its bonds exceed every one); an aromatic one counts
 * each bond not written '=' or '#' as 1 and one more for its ring's double bond (c: 4 - bonds - 1; n, o, s, p, b
 * none beyond their bonds). A hydrogen atom of its own ([H]) bonded to one heavy atom is counted on that atom.
 */
import * as OCL from "openchemlib";
import { TABLE_ATOMIC_NUMBER, tableValences } from "./valenceTable";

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

export interface WrittenBond {
  from: number;
  to: number;
  /** 2 for '=', 3 for '#', else 1 (single, aromatic or unstated). */
  order: number;
  /** Written '=' or '#'. */
  multiple: boolean;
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

/** A SMILES read as written (see the module comment), or undefined when it is outside the subset or malformed. */
export function readWrittenSmiles(smiles: string): WrittenSmiles | undefined {
  const atoms: WrittenAtom[] = [];
  const bonds: WrittenBond[] = [];
  const branches: number[] = [];
  const rings = new Map<number, { atom: number; bond: string | undefined }>();
  let previous: number | undefined;
  let bond: string | undefined;
  const join = (from: number, to: number, symbol: string | undefined): boolean => {
    if (from === to || bonds.some(entry => (entry.from === from && entry.to === to) || (entry.from === to && entry.to === from))) return false;
    bonds.push({ from, to, order: symbol === "=" ? 2 : symbol === "#" ? 3 : 1, multiple: symbol === "=" || symbol === "#" });
    return true;
  };
  for (let at = 0; at < smiles.length;) {
    const char = smiles[at]!;
    if (char === "(") {
      if (previous === undefined || bond !== undefined) return undefined;
      branches.push(previous);
      at++;
      continue;
    }
    if (char === ")") {
      if (branches.length === 0 || bond !== undefined) return undefined;
      previous = branches.pop();
      at++;
      continue;
    }
    if ("-=#:".includes(char)) {
      if (previous === undefined || bond !== undefined) return undefined;
      bond = char;
      at++;
      continue;
    }
    if (/[0-9%]/.test(char)) {
      let number: number;
      if (char === "%") {
        const digits = /^%(\d\d)/.exec(smiles.slice(at));
        if (!digits) return undefined;
        number = Number(digits[1]);
        at += 3;
      } else {
        number = Number(char);
        at++;
      }
      if (previous === undefined) return undefined;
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
    previous = index;
  }
  if (atoms.length === 0 || branches.length > 0 || rings.size > 0 || bond !== undefined) return undefined;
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

/** One atom's facts, as a key: element, charge, mass, hydrogens and heavy neighbours ("C q0 m0 h3 d1"). */
const factKey = (symbol: string, charge: number, mass: number, hydrogens: number, degree: number) =>
  `${symbol} q${charge} m${mass} h${hydrogens} d${degree}`;

/** Whether a written atom is a plain hydrogen of its own, bonded once to an atom that is not a hydrogen (counted on that atom). */
function foldedHydrogen(written: WrittenSmiles, atom: number, neighbours: readonly number[][]): boolean {
  const entry = written.atoms[atom]!;
  if (!isWrittenHydrogen(entry) || entry.mass !== 0 || entry.charge !== 0 || (entry.hydrogens ?? 0) !== 0) return false;
  const [only, ...more] = neighbours[atom]!;
  return only !== undefined && more.length === 0 && !isWrittenHydrogen(written.atoms[only]!) &&
    written.bonds.some(bond => ((bond.from === atom && bond.to === only) || (bond.to === atom && bond.from === only)) && bond.order === 1);
}

/**
 * What every atom of the written SMILES must be once read, as sorted fact keys: element, charge, mass, hydrogens
 * and the number of neighbours that are not plain hydrogens. An atom whose bonds exceed every valence the table
 * allows it gets hydrogens -1, which no reading has.
 */
export function writtenFacts(written: WrittenSmiles): string[] {
  const neighbours = written.atoms.map(() => [] as number[]);
  const sums = written.atoms.map(() => 0);
  for (const bond of written.bonds) {
    neighbours[bond.from]!.push(bond.to);
    neighbours[bond.to]!.push(bond.from);
    sums[bond.from]! += bond.order;
    sums[bond.to]! += bond.order;
  }
  const folded = written.atoms.map((_, atom) => foldedHydrogen(written, atom, neighbours));
  const keys: string[] = [];
  written.atoms.forEach((atom, index) => {
    if (folded[index]) return;
    const mine = neighbours[index]!;
    const foldedHere = mine.filter(other => folded[other]).length;
    let hydrogens: number;
    if (atom.hydrogens !== undefined) {
      hydrogens = atom.hydrogens;
    } else {
      const valences = tableValences(atom.symbol, 0) ?? [];
      const sum = sums[index]!;
      if (atom.aromatic) {
        hydrogens = valences.length === 0 ? -1 : Math.max(0, valences[0]! - sum - 1);
      } else {
        const valence = valences.find(value => value >= sum);
        hydrogens = valence === undefined ? -1 : valence - sum;
      }
    }
    keys.push(factKey(atom.symbol, atom.charge, atom.mass, hydrogens < 0 ? -1 : hydrogens + foldedHere, mine.length - foldedHere));
  });
  return keys.sort();
}

/** The same facts for a molecule as OpenChemLib holds it (a plain hydrogen atom bonded once to a heavy atom is counted on that atom). */
export function moleculeFacts(molecule: OCL.Molecule): string[] {
  molecule.ensureHelperArrays(OCL.Molecule.cHelperNeighbours);
  const count = molecule.getAllAtoms();
  const plainHydrogen = (atom: number) => molecule.getAtomicNo(atom) === 1 && molecule.getAtomMass(atom) === 0 && molecule.getAtomCharge(atom) === 0;
  const folded = (atom: number) => plainHydrogen(atom) && molecule.getAllConnAtoms(atom) === 1 &&
    molecule.getAtomicNo(molecule.getConnAtom(atom, 0)) !== 1 && molecule.getConnBondOrder(atom, 0) === 1;
  const keys: string[] = [];
  for (let atom = 0; atom < count; atom++) {
    if (folded(atom)) continue;
    let foldedHere = 0;
    for (let index = 0; index < molecule.getAllConnAtoms(atom); index++) if (folded(molecule.getConnAtom(atom, index))) foldedHere++;
    keys.push(factKey(atomSymbol(molecule, atom), molecule.getAtomCharge(atom), molecule.getAtomMass(atom),
      molecule.getImplicitHydrogens(atom) + foldedHere, molecule.getAllConnAtoms(atom) - foldedHere));
  }
  return keys.sort();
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
