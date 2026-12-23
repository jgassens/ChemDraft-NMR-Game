/**
 * Whether a problem's fragments can be assembled into its target in Fragments mode: any of them (no
 * fragment is special: none has to be used), each used whole or not at all, joined open valence to open valence (equal bond
 * orders; two open valences of one atom never), every open valence left over a hydrogen (assembly.ts's
 * fixed hydrogen counts). A loaded question bank is checked with this so that a fragment list that can
 * never give its target is flagged, never played and never changed.
 *
 * The search maps fragment atoms onto the target's atoms (element, charge and isotope equal; every bond
 * inside a fragment a bond of the target of the same order) until every target atom is covered, then
 * gives each remaining target bond to a pair of open valences of its order and checks each atom's
 * hydrogens. An aromatic target bond may be met by either Kekulé order (searched bond by bond, each choice
 * only where both atoms still have an open valence of that order). Whatever is found is confirmed exactly
 * as the game judges an assembly (assembledGraphSolves, solved.ts): the assembly's nitro normalisation,
 * readAssembledGraph's read-back, the formula and the identity check. Because the assembly writes a drawn
 * neutral nitro group N(=O)=O charge-separated, a target's [N+](=O)[O-] is also searched for as N(=O)=O.
 * Hydrogen fragments ([H]*) only stand for a hydrogen an open valence already gives, so they are not
 * needed for any target. The search is bounded (a node budget); a list it cannot settle within it is
 * "undecided", never "unbuildable".
 *
 * The pieces are tried in an order of the search's own (searchOrder), not the order they are listed in (a file
 * puts its Start here piece first, and any piece may be Start here), so a list's order decides neither the verdict
 * nor, for cards read from their SMILES, the nodes used. Cards with one SMILES keep their listed order among
 * themselves, and two such cards built from cuts may hold their atoms in different orders: which comes first can
 * then move the cost by a node or so (and so the verdict, only when the budget runs out right there). The search
 * also remembers the states it failed from (see place), so the fixed order does not repeat that work.
 *
 * The same search says which cards an answer it found uses (confirmedAnswerBeforeDeal), and, made to place one
 * given card first, whether that card can be part of an answer at all (cardCanBeInAnswer): the build area's start
 * card is chosen with these (suggestedStart.ts buildAreaStart).
 *
 * Two cards are the same card only when they are interchangeable (interchangeableCards): one SMILES is not enough,
 * since a card can fix hydrogens its SMILES does not state (cutting bond 0 of [CH2]C gives two C* cards, with 3 and
 * 2 hydrogens). The search's pruning of copies and its memory of failed states go by that, not by SMILES.
 */
import * as OCL from "openchemlib";
import type { AssembledGraph } from "./assembledStructure";
import { isHydrogenTemplate, OPEN_VALENCE, type FragmentTemplate } from "./fragments";
import { assembledGraphSolves } from "./solved";

export type FragmentCheck = { status: "buildable" } | { status: "unbuildable"; reason: string } | { status: "undecided" };

/** The default node budget of one check. */
export const NODE_BUDGET = 200_000;
/** Nodes one confirmation (a read-back and identity check, about a millisecond) counts for. */
const CONFIRM_COST = 500;
/** How long a check about to be dealt may take, ms; past it the set is dealt undecided. */
export const DEAL_CHECK_MS = 1000;
/** The most failed states one search remembers, and the most UTF-16 units their keys may hold together (8 MB). */
const FAILED_STATES = 1 << 16;
const FAILED_STATE_UNITS = 1 << 22;
/** Past this many kinds of card (kindsOf) nothing is remembered: a key holds one unit per kind, rebuilt at every step. */
const FAILED_STATE_KINDS = 1024;
const now = () => (typeof performance !== "undefined" ? performance.now() : Date.now());

interface TargetAtom {
  element: string;
  charge: number;
  mass: number;
  hydrogens: number;
  /** Neighbour atom → bond index. */
  bonds: Map<number, number>;
}

interface TargetBond {
  a: number;
  b: number;
  order: number;
  aromatic: boolean;
}

interface PieceAtom {
  element: string;
  charge: number;
  mass: number;
  hydrogens: number;
  /** Orders of the open valences on this atom. */
  ports: number[];
  /** Neighbour piece atom → bond order. */
  bonds: Map<number, number>;
}

interface Piece {
  index: number;
  smiles: string;
  atoms: PieceAtom[];
}

function pieceOf(template: FragmentTemplate, index: number): Piece {
  const real = new Map<number, number>();
  template.atoms.forEach((atom, i) => {
    if (atom.element !== OPEN_VALENCE) real.set(i, real.size);
  });
  const atoms: PieceAtom[] = [...real.keys()].map(i => {
    const atom = template.atoms[i];
    return { element: atom.element, charge: atom.charge, mass: atom.mass ?? 0, hydrogens: atom.hCount, ports: [], bonds: new Map() };
  });
  for (const bond of template.bonds) {
    const a = real.get(bond.a1);
    const b = real.get(bond.a2);
    if (a !== undefined && b !== undefined) {
      atoms[a].bonds.set(b, bond.order);
      atoms[b].bonds.set(a, bond.order);
    } else if (a !== undefined) atoms[a].ports.push(bond.order);
    else if (b !== undefined) atoms[b].ports.push(bond.order);
  }
  return { index, smiles: template.smiles, atoms };
}

/** The most steps interchangeablePieces takes before it calls two cards different (which only costs pruning). */
const SAME_CARD_STEPS = 10_000;

/**
 * Whether two pieces are the same card: a one-to-one map of their atoms that keeps every atom's element, charge,
 * isotope, fixed hydrogens and open valences, and every bond and its order. A search too long to finish
 * (SAME_CARD_STEPS) says they differ.
 */
function interchangeablePieces(a: Piece, b: Piece): boolean {
  if (a.atoms.length !== b.atoms.length) return false;
  const label = (atom: PieceAtom) => [
    atom.element, atom.charge, atom.mass, atom.hydrogens, [...atom.ports].sort().join("."), [...atom.bonds.values()].sort().join(".")
  ].join(",");
  const labelsA = a.atoms.map(label);
  const labelsB = b.atoms.map(label);
  if ([...labelsA].sort().join("|") !== [...labelsB].sort().join("|")) return false;
  const map: number[] = Array(a.atoms.length).fill(-1);
  const taken = new Set<number>();
  let steps = 0;
  const extend = (i: number): boolean => {
    if (i === a.atoms.length) return true;
    if (++steps > SAME_CARD_STEPS) return false;
    for (let j = 0; j < b.atoms.length; j++) {
      if (taken.has(j) || labelsA[i] !== labelsB[j]) continue;
      let fits = true;
      for (const [neighbour, order] of a.atoms[i].bonds) {
        if (neighbour < i && b.atoms[j].bonds.get(map[neighbour]) !== order) {
          fits = false;
          break;
        }
      }
      if (!fits) continue;
      map[i] = j;
      taken.add(j);
      if (extend(i + 1)) return true;
      taken.delete(j);
      map[i] = -1;
      if (steps > SAME_CARD_STEPS) return false;
    }
    return false;
  };
  return extend(0);
}

/**
 * Whether two cards are interchangeable: the same SMILES and the same card atom for atom, fixed hydrogens included
 * (two C* cards with 3 and 2 hydrogens are different cards).
 */
export function interchangeableCards(a: FragmentTemplate, b: FragmentTemplate): boolean {
  return a === b || (a.smiles === b.smiles && interchangeablePieces(pieceOf(a, 0), pieceOf(b, 0)));
}

/** An atom's hydrogens that are not atoms of their own ([2H] stays an atom), as fragments.ts counts them. */
function unrepresentedHydrogens(molecule: OCL.Molecule, atom: number): number {
  let kept = 0;
  for (let i = 0; i < molecule.getAllConnAtoms(atom); i++) {
    const neighbour = molecule.getConnAtom(atom, i);
    if (neighbour < molecule.getAtoms() && molecule.getAtomicNo(neighbour) === 1) kept++;
  }
  return Math.max(0, molecule.getAllHydrogens(atom) - kept);
}

interface Target {
  atoms: TargetAtom[];
  bonds: TargetBond[];
  components: number;
  /** Charge-separated nitro groups [N+](=O)[O-]: their N, the O⁻ and the bond to it. */
  nitro: { n: number; o: number; bond: number }[];
}

function readTarget(smiles: string): Target {
  const molecule = OCL.Molecule.fromSmiles(smiles);
  molecule.removeExplicitHydrogens();
  molecule.ensureHelperArrays(OCL.Molecule.cHelperRings);
  const count = molecule.getAtoms();
  const atoms: TargetAtom[] = Array.from({ length: count }, (_, i) => ({
    element: molecule.getAtomLabel(i), charge: molecule.getAtomCharge(i), mass: molecule.getAtomMass(i),
    hydrogens: unrepresentedHydrogens(molecule, i), bonds: new Map()
  }));
  const bonds: TargetBond[] = [];
  for (let bond = 0; bond < molecule.getBonds(); bond++) {
    const a = molecule.getBondAtom(0, bond);
    const b = molecule.getBondAtom(1, bond);
    if (a >= count || b >= count) continue;
    atoms[a].bonds.set(b, bonds.length);
    atoms[b].bonds.set(a, bonds.length);
    bonds.push({ a, b, order: molecule.getBondOrder(bond), aromatic: molecule.isAromaticBond(bond) });
  }
  const components = count === 0 ? 0 : molecule.getFragmentNumbers(Array<number>(molecule.getAllAtoms()).fill(0), false, false);
  const terminalOxygen = (atom: number, charge: number) =>
    atoms[atom].element === "O" && atoms[atom].charge === charge && atoms[atom].mass === 0 && atoms[atom].bonds.size === 1;
  const nitro = atoms.flatMap((atom, n) => {
    if (atom.element !== "N" || atom.charge !== 1 || atom.bonds.size !== 3 || atom.hydrogens !== 0) return [];
    const own = [...atom.bonds.entries()];
    const minus = own.filter(([o, bond]) => terminalOxygen(o, -1) && bonds[bond].order === 1);
    const double = own.filter(([o, bond]) => terminalOxygen(o, 0) && bonds[bond].order === 2);
    return minus.length === 1 && double.length === 1 ? [{ n, o: minus[0][0], bond: minus[0][1] }] : [];
  });
  return { atoms, bonds, components, nitro };
}

/** The target with its charge-separated nitro groups written neutral, N(=O)=O, as a drawn one is before normalisation. */
function withNeutralNitro(target: Target): Target {
  const atoms = target.atoms.map(atom => ({ ...atom }));
  const bonds = target.bonds.map(bond => ({ ...bond }));
  for (const { n, o, bond } of target.nitro) {
    atoms[n].charge = 0;
    atoms[o].charge = 0;
    bonds[bond].order = 2;
  }
  return { ...target, atoms, bonds, nitro: [] };
}

const orderFits = (bond: TargetBond, order: number) => bond.order === order || (bond.aromatic && (order === 1 || order === 2));

/** Check a problem's fragments against its target SMILES (one that states no configuration). Any of them may be left unused. */
export function checkFragmentsBuildTarget(targetSmiles: string, templates: readonly FragmentTemplate[]): FragmentCheck {
  return checkFragmentsWithin(targetSmiles, templates, NODE_BUDGET).check;
}

/**
 * checkFragmentsBuildTarget with a node budget of its own and, optionally, a deadline (a performance.now()
 * time); also says how many nodes it used and whether the deadline cut it short. Either limit gives
 * "undecided", never "unbuildable".
 */
export function checkFragmentsWithin(
  targetSmiles: string, templates: readonly FragmentTemplate[], nodeBudget: number, deadline = Infinity
): { check: FragmentCheck; nodes: number; timedOut?: boolean } {
  const { check, nodes, timedOut } = checkWith(targetSmiles, templates, nodeBudget, deadline);
  return { check, nodes, ...(timedOut ? { timedOut: true } : {}) };
}

/**
 * Whether a given card can be part of an answer: the bounded search of checkFragmentsWithin, made to use that card
 * (a template index). "buildable" when an assembly that uses it gives the target, "unbuildable" when none does,
 * "undecided" when a limit cut the search short, and for a hydrogen card, which only stands for a hydrogen an open
 * valence already gives. With `confirmEstimate` (how long one confirmation of the target takes, ms) and a deadline,
 * no confirmation is started that would end past the deadline.
 */
export function cardCanBeInAnswer(
  targetSmiles: string, templates: readonly FragmentTemplate[], card: number, nodeBudget = NODE_BUDGET, deadline = Infinity, confirmEstimate?: number
): FragmentCheck {
  if (!Number.isInteger(card) || card < 0 || card >= templates.length) return { status: "unbuildable", reason: "there is no such card" };
  if (isHydrogenTemplate(templates[card])) return { status: "undecided" };
  return checkWith(targetSmiles, templates, nodeBudget, deadline, card, confirmEstimate).check;
}

/**
 * The check, with the cards of the answer it found (template indices, ascending; null without one) and how long its
 * last confirmation took. With `confirmEstimate` (ms) and a deadline, no confirmation is started that would end past
 * the deadline (Budget guardConfirms).
 */
function checkWith(
  targetSmiles: string, templates: readonly FragmentTemplate[], nodeBudget: number, deadline: number, forced?: number, confirmEstimate?: number
): { check: FragmentCheck; nodes: number; timedOut: boolean; answer: readonly number[] | null; confirmMs: number } {
  const refused = (reason: string) => ({ check: { status: "unbuildable" as const, reason }, nodes: 0, timedOut: false, answer: null, confirmMs: 0 });
  if (templates.length === 0) return refused("there are no fragments");
  let target: Target;
  try {
    target = readTarget(targetSmiles);
  } catch (error) {
    return refused(`the target SMILES cannot be read (${(error as Error).message})`);
  }
  if (target.atoms.length === 0) return refused("the target has no atoms");
  if (target.components !== 1) return refused("the target is not one connected molecule");
  // Hydrogen fragments only stand for hydrogens.
  const pieces = templates.map(pieceOf).filter((_, index) => !isHydrogenTemplate(templates[index])).sort(searchOrder);

  const counts = (atoms: readonly { element: string }[]) => {
    const map = new Map<string, number>();
    for (const atom of atoms) map.set(atom.element, (map.get(atom.element) ?? 0) + 1);
    return map;
  };
  const need = counts(target.atoms);
  const have = counts(pieces.flatMap(piece => piece.atoms));
  for (const [element, n] of need) {
    if ((have.get(element) ?? 0) < n) return refused(`the fragments have too few ${element} atoms for the target`);
  }

  const budget: Budget = {
    nodes: 0, exhausted: false, timedOut: false, deadline,
    confirmMs: confirmEstimate ?? 0, guardConfirms: confirmEstimate !== undefined && deadline !== Infinity
  };
  let found = search(targetSmiles, target, pieces, budget, nodeBudget, forced);
  if (!found && !budget.exhausted && target.nitro.length > 0) found = search(targetSmiles, withNeutralNitro(target), pieces, budget, nodeBudget, forced);
  const check: FragmentCheck = found
    ? { status: "buildable" }
    : budget.exhausted ? { status: "undecided" } : { status: "unbuildable", reason: "no way of joining them gives the target" };
  return { check, nodes: budget.nodes, timedOut: budget.timedOut, answer: found, confirmMs: budget.confirmMs };
}

const openValences = (piece: Piece) => piece.atoms.reduce((sum, atom) => sum + atom.ports.length, 0);

/**
 * The order the search tries pieces in: fewest open valences first, then fewest atoms, then by SMILES (code
 * unit order, not the locale's). Pieces with one SMILES stay in their listed order (place tries the first unused
 * one only); see the header for what that can change. Chosen by measurement: cholesterol's default pieces settle
 * in about 700 nodes this way, and took 154,000 in their default order and up to 595,000 with another piece first.
 */
function searchOrder(a: Piece, b: Piece): number {
  return openValences(a) - openValences(b) || a.atoms.length - b.atoms.length || (a.smiles < b.smiles ? -1 : a.smiles > b.smiles ? 1 : 0);
}

/**
 * Each piece's kind, by position: pieces are of one kind when they are interchangeable (interchangeablePieces),
 * numbered from 0 in the order their first piece comes.
 */
function kindsOf(pieces: readonly Piece[]): number[] {
  // The first piece of each kind, with its kind, by SMILES.
  const firsts = new Map<string, { piece: Piece; kind: number }[]>();
  let count = 0;
  return pieces.map(piece => {
    const same = firsts.get(piece.smiles) ?? [];
    const found = same.find(first => interchangeablePieces(first.piece, piece));
    if (found) return found.kind;
    same.push({ piece, kind: count });
    firsts.set(piece.smiles, same);
    return count++;
  });
}

interface Budget {
  nodes: number;
  exhausted: boolean;
  timedOut: boolean;
  deadline: number;
  /** How long the last confirmation took, ms (or the estimate given before the first). */
  confirmMs: number;
  /**
   * Whether a confirmation that would end past the deadline (by confirmMs) is not started: the search is then cut
   * short as by the deadline. One confirmation of a large target takes tens of milliseconds, more than the 64 nodes
   * between looks at the clock.
   */
  guardConfirms: boolean;
}

/**
 * The cards (template indices, ascending) of an assembly of the pieces into `target`, as the game confirms it, or
 * null when there is none; sets `budget.exhausted` when it runs out. With `forced` (a template index), only an
 * assembly that uses that card counts.
 */
function search(
  targetSmiles: string, target: Target, pieces: readonly Piece[], budget: Budget, nodeBudget: number, forced?: number
): readonly number[] | null {
  const owner: (number | undefined)[] = Array(target.atoms.length).fill(undefined); // target atom → piece index
  const image: (number | undefined)[] = Array(target.atoms.length).fill(undefined); // target atom → piece atom
  const used = new Set<number>();
  // The state place() starts from, kept as it changes: the covered target atoms (16 to a word) and how many
  // pieces of each kind (interchangeable cards, kindsOf) are used.
  const covered = new Uint16Array(Math.ceil(target.atoms.length / 16));
  const kind = kindsOf(pieces);
  const kindCount = kind.reduce((most, entry) => Math.max(most, entry + 1), 0);
  const usedOfKind = new Uint16Array(kindCount);
  /** States place() failed from without reaching joinsWork (see place), as many as the limits above allow. */
  const failed = new Set<string>();
  const remember = kindCount <= FAILED_STATE_KINDS;
  const failedLimit = remember ? Math.min(FAILED_STATES, Math.floor(FAILED_STATE_UNITS / (covered.length + kindCount))) : 0;
  let joinsTried = 0;
  /** Count nodes; false (and exhausted) once the budget is spent or the deadline has passed (looked at every 64 nodes). */
  let sinceClock = 0;
  const step = (cost = 1) => {
    budget.nodes += cost;
    if (budget.nodes > nodeBudget) budget.exhausted = true;
    sinceClock += cost;
    if (!budget.exhausted && budget.deadline !== Infinity && sinceClock >= 64) {
      sinceClock = 0;
      if (now() > budget.deadline) {
        budget.exhausted = true;
        budget.timedOut = true;
      }
    }
    return !budget.exhausted;
  };

  const compatible = (piece: PieceAtom, atom: TargetAtom) =>
    piece.element === atom.element && piece.charge === atom.charge && piece.mass === atom.mass && piece.hydrogens <= atom.hydrogens;

  /** Every embedding of a piece with its atom `start` on target atom `at`: piece atom → target atom. */
  function* embeddings(piece: Piece, start: number, at: number): Generator<number[]> {
    const map: number[] = Array(piece.atoms.length).fill(-1);
    const taken = new Set<number>();
    const order: number[] = [];
    // Breadth-first order of the piece's atoms from `start` along its own bonds.
    const queue = [start];
    const seen = new Set([start]);
    while (queue.length > 0) {
      const next = queue.shift()!;
      order.push(next);
      for (const neighbour of piece.atoms[next].bonds.keys()) {
        if (!seen.has(neighbour)) {
          seen.add(neighbour);
          queue.push(neighbour);
        }
      }
    }
    if (order.length !== piece.atoms.length) return; // A piece in two parts cannot be placed whole.
    function* place(k: number): Generator<number[]> {
      if (!step()) return;
      if (k === order.length) {
        yield map.slice();
        return;
      }
      const atom = order[k];
      const candidates = k === 0 ? [at] : (() => {
        // Any target neighbour of an already placed piece neighbour.
        const placed = [...piece.atoms[atom].bonds.keys()].find(neighbour => map[neighbour] >= 0)!;
        return [...target.atoms[map[placed]].bonds.keys()];
      })();
      for (const candidate of candidates) {
        if (taken.has(candidate) || owner[candidate] !== undefined) continue;
        if (!compatible(piece.atoms[atom], target.atoms[candidate])) continue;
        let fits = true;
        for (const [neighbour, order] of piece.atoms[atom].bonds) {
          if (map[neighbour] < 0) continue;
          const bond = target.atoms[candidate].bonds.get(map[neighbour]);
          if (bond === undefined || !orderFits(target.bonds[bond], order)) {
            fits = false;
            break;
          }
        }
        if (!fits) continue;
        map[atom] = candidate;
        taken.add(candidate);
        yield* place(k + 1);
        map[atom] = -1;
        taken.delete(candidate);
        if (budget.exhausted) return;
      }
    }
    yield* place(0);
  }

  /** Whether each placed atom's open valences can take its bonds to other atoms and leave its hydrogens. */
  function locallyFeasible(piece: Piece, map: readonly number[]): boolean {
    return piece.atoms.every((atom, i) => {
      const t = map[i];
      const external = [...target.atoms[t].bonds.entries()].filter(([neighbour]) => !map.includes(neighbour) || !atom.bonds.has(map.indexOf(neighbour)));
      if (external.length > atom.ports.length) return false;
      const portSum = atom.ports.reduce((sum, order) => sum + order, 0);
      let low = 0;
      let high = 0;
      for (const [, bond] of external) {
        const b = target.bonds[bond];
        low += b.aromatic ? 1 : b.order;
        high += b.aromatic ? 2 : b.order;
      }
      const left = portSum + atom.hydrogens - target.atoms[t].hydrogens;
      return left >= low && left <= high;
    });
  }

  /** The bonds not inside one piece: they must each be a join of two open valences. */
  function joinBonds(): number[] {
    return target.bonds.flatMap((bond, index) => {
      const pa = owner[bond.a];
      const pb = owner[bond.b];
      if (pa === pb && pieces[pa!].atoms[image[bond.a]!].bonds.has(image[bond.b]!)) return [];
      return [index];
    });
  }

  const pieceAtom = (t: number) => pieces[owner[t]!].atoms[image[t]!];

  /**
   * Orders for the join bonds such that every atom's open valences and hydrogens work out, confirmed as the
   * game judges it. Aromatic bonds are given an order one at a time, only where both atoms still have an
   * open valence of it.
   */
  function joinsWork(): boolean {
    const joins = joinBonds();
    const ports = target.atoms.map((_, t) => [...pieceAtom(t).ports]);
    const take = (t: number, order: number) => {
      const at = ports[t].indexOf(order);
      if (at < 0) return false;
      ports[t].splice(at, 1);
      return true;
    };
    const chosen = new Map<number, number>();
    for (const index of joins) {
      const bond = target.bonds[index];
      if (bond.aromatic) continue;
      if (!take(bond.a, bond.order) || !take(bond.b, bond.order)) return false;
      chosen.set(index, bond.order);
    }
    const flexible = joins.filter(index => target.bonds[index].aromatic);
    const assign = (k: number): boolean => {
      if (!step()) return false;
      if (k === flexible.length) {
        const hydrogensFit = target.atoms.every((atom, t) => pieceAtom(t).hydrogens + ports[t].reduce((sum, order) => sum + order, 0) === atom.hydrogens);
        return hydrogensFit && step(CONFIRM_COST) && confirm(chosen, ports);
      }
      const index = flexible[k];
      const bond = target.bonds[index];
      for (const order of [1, 2]) {
        if (!take(bond.a, order)) continue;
        if (!take(bond.b, order)) {
          ports[bond.a].push(order);
          continue;
        }
        chosen.set(index, order);
        if (assign(k + 1)) return true;
        chosen.delete(index);
        ports[bond.a].push(order);
        ports[bond.b].push(order);
        if (budget.exhausted) return false;
      }
      return false;
    };
    return assign(0);
  }

  /** The assembly these joins make, judged by the game's own check (assembledGraphSolves). */
  function confirm(joinOrders: ReadonlyMap<number, number>, leftOpen: readonly number[][]): boolean {
    const graph: AssembledGraph = {
      atoms: target.atoms.map((_, t) => {
        const atom = pieceAtom(t);
        return {
          id: String(t), element: atom.element, charge: atom.charge, ...(atom.mass ? { mass: atom.mass } : {}),
          hydrogens: atom.hydrogens + leftOpen[t].reduce((sum, order) => sum + order, 0)
        };
      }),
      bonds: target.bonds.map((bond, index) => ({
        a: bond.a, b: bond.b, order: joinOrders.get(index) ?? pieceAtom(bond.a).bonds.get(image[bond.b]!)!
      }))
    };
    const started = now();
    if (budget.guardConfirms && started + budget.confirmMs > budget.deadline) {
      budget.exhausted = true;
      budget.timedOut = true;
      return false;
    }
    try {
      return assembledGraphSolves(targetSmiles, graph);
    } catch {
      return false;
    } finally {
      budget.confirmMs = now() - started;
    }
  }

  /**
   * Covers the first uncovered target atom, and so on until all are covered and joinsWork decides. Below
   * joinsWork, what can be placed depends only on which atoms are covered and which pieces are left (embeddings
   * and locallyFeasible look at nothing else). Pieces of one kind (interchangeable cards, kindsOf) are always
   * taken in the same order within one search, so how many are used says which. A state that failed without
   * reaching joinsWork therefore fails however it is reached again, and is remembered. One below which joinsWork
   * ran is not (its verdict also depends on how the covered atoms were placed), nor one cut short by the budget, nor
   * any when there are too many kinds to key.
   */
  function place(): boolean {
    if (budget.exhausted) return false;
    const next = owner.findIndex(entry => entry === undefined);
    if (next < 0) {
      joinsTried++;
      return joinsWork();
    }
    const state = remember ? String.fromCharCode(...covered, ...usedOfKind) : "";
    if (remember && failed.has(state)) return false;
    const joinsBefore = joinsTried;
    const tried = new Set<number>();
    for (const [position, piece] of pieces.entries()) {
      if (used.has(piece.index)) continue;
      // Two unused copies of one card are interchangeable: try the first only.
      if (tried.has(kind[position])) continue;
      tried.add(kind[position]);
      for (let start = 0; start < piece.atoms.length; start++) {
        if (!compatible(piece.atoms[start], target.atoms[next])) continue;
        for (const map of embeddings(piece, start, next)) {
          if (!locallyFeasible(piece, map)) continue;
          if (placedThen(piece, map, place)) return true;
          if (budget.exhausted) return false;
        }
      }
    }
    if (remember && joinsTried === joinsBefore && !budget.exhausted && failed.size < failedLimit) failed.add(state);
    return false;
  }

  /** Put a piece on the target atoms of `map`, run `then`, and take it off again unless `then` succeeded. */
  function placedThen(piece: Piece, map: readonly number[], then: () => boolean): boolean {
    const position = pieces.indexOf(piece);
    map.forEach((t, i) => {
      owner[t] = position;
      image[t] = i;
      covered[t >> 4] |= 1 << (t & 15);
    });
    used.add(piece.index);
    usedOfKind[kind[position]]++;
    if (then()) return true;
    used.delete(piece.index);
    usedOfKind[kind[position]]--;
    for (const t of map) {
      owner[t] = undefined;
      image[t] = undefined;
      covered[t >> 4] &= ~(1 << (t & 15));
    }
    return false;
  }

  /**
   * The forced piece first, on every place it fits (its atom 0 on each target atom in turn, so each embedding is
   * tried once), then place() as usual. Every state place() then starts from holds the forced piece, so a state's
   * key (covered atoms, pieces used of each kind) still says which pieces are left: of the forced piece's kind,
   * the forced one and the first of its other copies. The memory of failed states stays sound.
   */
  function placeForced(piece: Piece): boolean {
    if (piece.atoms.length === 0) return false;
    for (let t = 0; t < target.atoms.length; t++) {
      if (!compatible(piece.atoms[0], target.atoms[t])) continue;
      for (const map of embeddings(piece, 0, t)) {
        if (!locallyFeasible(piece, map)) continue;
        if (placedThen(piece, map, place)) return true;
        if (budget.exhausted) return false;
      }
    }
    return false;
  }

  const forcedPiece = forced === undefined ? undefined : pieces.find(piece => piece.index === forced);
  if (forced !== undefined && !forcedPiece) return null;
  return (forcedPiece ? placeForced(forcedPiece) : place()) ? [...used].sort((a, b) => a - b) : null;
}

/**
 * Whether the answer to a deal leaves a card unused, knowable the moment it is dealt. Every target atom is
 * covered by exactly one whole card (see `search`), and a hydrogen card only stands for a hydrogen an open
 * valence already gives. Hydrogen cards are left out of the count: a deal has a spare card when its other
 * cards hold more atoms than the target, or one of them has no atom. Equal counts mean every such card is
 * needed. Reads the target and the cards only; never the player's moves. False when the target cannot be read.
 */
export function dealHasSpareCard(targetSmiles: string, templates: readonly FragmentTemplate[]): boolean {
  if (templates.length === 0) return false;
  let size = targetSizes.get(targetSmiles);
  if (size === undefined) {
    try {
      size = readTarget(targetSmiles).atoms.length;
    } catch {
      size = null;
    }
    targetSizes.set(targetSmiles, size);
  }
  if (size === null) return false;
  const pieces = templates.map(pieceOf).filter((_, index) => !isHydrogenTemplate(templates[index]));
  if (pieces.some(piece => piece.atoms.length === 0)) return true;
  return pieces.reduce((sum, piece) => sum + piece.atoms.length, 0) > size;
}

/** The atoms of each target dealHasSpareCard has read (null: it could not be read), by SMILES. */
const targetSizes = new Map<string, number | null>();

/**
 * How long the search made to use a given card may take before a deal (cardCanBeInAnswerBeforeDeal), ms, its
 * confirmations included: the build area's start card is chosen in about 60 ms at most (suggestedStart.ts).
 */
export const START_CHECK_MS = 40;

interface DealCheck {
  check: FragmentCheck;
  answer: readonly number[] | null;
  /** How long the check's last confirmation took, ms: the estimate for a confirmation of the same target. */
  confirmMs: number;
  /** cardCanBeInAnswerBeforeDeal's answers, by card. */
  cards: Map<number, FragmentCheck>;
}

const dealChecks = new Map<string, DealCheck>();

/** The cached check of a deal, keyed by its target and its cards (each card's SMILES and fixed hydrogens). */
function dealCheck(targetSmiles: string, templates: readonly FragmentTemplate[]): DealCheck {
  const key = JSON.stringify([targetSmiles, templates.map(template => [template.smiles, template.atoms.map(atom => atom.hCount)])]);
  let entry = dealChecks.get(key);
  if (!entry) {
    const { check, answer, confirmMs } = checkWith(targetSmiles, templates, NODE_BUDGET, now() + DEAL_CHECK_MS);
    entry = { check, answer, confirmMs, cards: new Map() };
    dealChecks.set(key, entry);
  }
  return entry;
}

/**
 * The check of a set about to be dealt (cached by target and fragment SMILES): a loaded bank's problem whose
 * check did not fit in the file's budget, and every generated set, go through the same check before they
 * are dealt. Undecided sets are dealt.
 */
export function checkBeforeDeal(targetSmiles: string, templates: readonly FragmentTemplate[]): FragmentCheck {
  return dealCheck(targetSmiles, templates).check;
}

/**
 * The cards (template indices, ascending) of the answer checkBeforeDeal confirmed, from the same cached search;
 * null when it confirmed none (undecided or unbuildable). Hydrogen cards are never among them.
 */
export function confirmedAnswerBeforeDeal(targetSmiles: string, templates: readonly FragmentTemplate[]): readonly number[] | null {
  return dealCheck(targetSmiles, templates).answer;
}

/**
 * cardCanBeInAnswer for a deal, cached with the deal's check (checkBeforeDeal): the search made to use the card
 * stops at START_CHECK_MS, starting no confirmation that would end past it (estimated by the deal check's last
 * one), and is then undecided.
 */
export function cardCanBeInAnswerBeforeDeal(targetSmiles: string, templates: readonly FragmentTemplate[], card: number): FragmentCheck {
  const { cards, confirmMs } = dealCheck(targetSmiles, templates);
  let check = cards.get(card);
  if (!check) {
    check = cardCanBeInAnswer(targetSmiles, templates, card, NODE_BUDGET, now() + START_CHECK_MS, confirmMs);
    cards.set(card, check);
  }
  return check;
}
