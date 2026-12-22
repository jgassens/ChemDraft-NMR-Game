/**
 * Cuts and fragments for the Problem Setter (the problem-set builder): which bonds of a target a tutor may cut, the default
 * cuts, the fragments a set of cuts gives, the "faithful" check that those fragments are exactly the
 * target taken apart (stronger than the game's existential fragment check), and the Start here piece.
 *
 * Bond indices are OpenChemLib's for the target after removeExplicitHydrogens (preparedTarget), as
 * generateFragments numbers them. The target is always the builder's canonical SMILES (readMolecule.ts),
 * so an index means the same bond wherever it is stored.
 *
 * Nothing here changes a cut silently: a refused cut says why, and default cuts that had to be reduced say
 * so (`adjusted`).
 *
 * Every check runs against a time budget (CHECK_BUDGET_MS, 2 s, limits.ts): default cuts and all their retries
 * share one, and so does a tap. What does not fit is refused with a plain reason (TOO_MANY_WAYS, CHECK_TOO_LONG),
 * never a stall. The page runs these in a Web Worker (checks.ts, checksWorker.ts, checksClient.ts); the
 * synchronous functions here are what the worker runs, and what tests call.
 */
import * as OCL from "openchemlib";
import type { AssembledGraph } from "../../mark/assembledStructure";
import { DEFAULT_VIEW, FragmentAssembly, type PortRef } from "../../mark/assembly";
import { checkFragmentsWithin, NODE_BUDGET } from "../../mark/fragmentCheck";
import {
  fragmentsFromCuts, generatedCuts, generatedOrder, OPEN_VALENCE, preparedTarget, smilesStructureError, templateFromSmiles, type FragmentTemplate
} from "../../mark/fragments";
import { assembledGraphSolves } from "../../mark/solved";
import { CHECK_BUDGET_MS, now } from "./limits";

export const NOT_SINGLE = "Only single bonds can be cut";
export const HYDROGEN_BOND = "A bond to hydrogen cannot be cut";
export const NITRO_BOND = "A nitro group stays in one piece";
export const NO_SUCH_BOND = "There is no such bond in this molecule";
export const CANNOT_JOIN = "These cuts would leave a piece the game cannot join";
/** Default cuts that did not fit the time budget: the tile starts uncut, and the tutor marks the cuts. */
export const TOO_MANY_WAYS = "Too many ways to cut this one automatically: mark the cuts yourself.";
/** A tutor's cuts whose check did not fit the time budget. */
export const CHECK_TOO_LONG = "Checking these cuts took too long. Cut fewer bonds, or cut them elsewhere.";
/** Not even the uncut target passes the faithful check (shown on the tile; readMolecule.ts re-exports it). */
export const NOT_CUTTABLE_REFUSAL = "The game cannot check this molecule from fragments, even uncut.";
/** Hydrogen-only fragments cannot be offered by the game. */
export const HYDROGEN_ONLY_REFUSAL = "The game cannot offer a molecule made only of hydrogen: hydrogen-only fragments are rejected by the game.";
/** The failure the faithful check gives when its deadline passes (the result is not cached). */
export const CHECK_TIMED_OUT = "the check did not finish within its time budget";
/** The most heavy atoms a Problem Setter target may have (owner's cap), so one faithful check stays well inside its budget. */
export const MAX_BUILDER_HEAVY_ATOMS = 40;
export const TOO_LARGE_FOR_SET = `Too large for a problem set: at most ${MAX_BUILDER_HEAVY_ATOMS} heavy atoms`;

export type Cuttable = { cuttable: true } | { cuttable: false; reason: string };

/** A target read for cutting: its prepared OpenChemLib molecule (explicit hydrogens removed, rings perceived). */
export interface CutTarget {
  smiles: string;
  molecule: OCL.Molecule;
}

const targets = new Map<string, CutTarget>();

/**
 * The target prepared for cutting (cached per SMILES). Throws a CutError for an unreadable SMILES (OpenChemLib
 * reads 'C(' as methane: refused first) and for one above MAX_BUILDER_HEAVY_ATOMS, so no cut, tap or check of
 * a larger target ever runs.
 */
export function cutTarget(smiles: string): CutTarget {
  let target = targets.get(smiles);
  if (!target) {
    const structure = smilesStructureError(smiles);
    if (structure) throw new CutError(structure);
    target = { smiles, molecule: preparedTarget(smiles) };
    if (heavyAtomCount(target.molecule) > MAX_BUILDER_HEAVY_ATOMS) throw new CutError(TOO_LARGE_FOR_SET);
    targets.set(smiles, target);
  }
  return target;
}

/** The heavy atoms of a molecule (every atom but hydrogen and its isotopes). */
export function heavyAtomCount(molecule: OCL.Molecule): number {
  let count = 0;
  for (let atom = 0; atom < molecule.getAllAtoms(); atom++) if (molecule.getAtomicNo(atom) > 1) count++;
  return count;
}

/** Empties the per-SMILES caches (tests time the uncached work). */
export function clearCutCaches(): void {
  targets.clear();
  faithfulChecks.clear();
}

/** Whether atom `n` is a nitro-type N: bonded to at least two terminal oxygens (the generator keeps them together). */
function terminalOxygens(molecule: OCL.Molecule, atom: number): number[] {
  if (molecule.getAtomLabel(atom) !== "N") return [];
  const oxygens: number[] = [];
  for (let i = 0; i < molecule.getConnAtoms(atom); i++) {
    const other = molecule.getConnAtom(atom, i);
    if (molecule.getAtomLabel(other) === "O" && molecule.getConnAtoms(other) === 1) oxygens.push(other);
  }
  return oxygens.length >= 2 ? oxygens : [];
}

/**
 * Whether a bond may be cut: order 1 and not aromatic (whatever the Kekulé form says), between two heavy
 * atoms (never to H or D), and not an N–O bond of a nitro group (whatever its charges). The one predicate
 * used for default cuts, taps, restored drafts and export.
 */
export function isCuttableBond(target: CutTarget, bond: number): Cuttable {
  const { molecule } = target;
  if (!Number.isInteger(bond) || bond < 0 || bond >= molecule.getBonds()) return { cuttable: false, reason: NO_SUCH_BOND };
  const a1 = molecule.getBondAtom(0, bond);
  const a2 = molecule.getBondAtom(1, bond);
  if (molecule.getAtomicNo(a1) === 1 || molecule.getAtomicNo(a2) === 1) return { cuttable: false, reason: HYDROGEN_BOND };
  if (molecule.isAromaticBond(bond) || molecule.getBondOrder(bond) !== 1) return { cuttable: false, reason: NOT_SINGLE };
  if (terminalOxygens(molecule, a1).includes(a2) || terminalOxygens(molecule, a2).includes(a1)) return { cuttable: false, reason: NITRO_BOND };
  return { cuttable: true };
}

/** Every cuttable bond of a target, in index order. */
export function cuttableBonds(smiles: string): number[] {
  const target = cutTarget(smiles);
  return Array.from({ length: target.molecule.getBonds() }, (_, bond) => bond).filter(bond => isCuttableBond(target, bond).cuttable);
}

// ---------------------------------------------------------------------------------------------------------
// Molecular weight and Start here

const elementWeights = new Map<string, number>();

/** OpenChemLib's relative weight of one atom of an element (an isotope's mass when `mass` is given), no hydrogens. */
function atomWeight(element: string, mass?: number): number {
  const key = `${mass ?? ""}${element}`;
  let weight = elementWeights.get(key);
  if (weight === undefined) {
    weight = OCL.Molecule.fromSmiles(`[${key}]`).getMolecularFormula().relativeWeight;
    elementWeights.set(key, weight);
  }
  return weight;
}

/**
 * A fragment's molecular weight: its own atoms (an isotope's mass where one is stated) and their implicit and
 * explicit hydrogens; an open valence weighs nothing.
 */
export function fragmentWeight(template: FragmentTemplate): number {
  let weight = 0;
  for (const atom of template.atoms) {
    if (atom.element === OPEN_VALENCE) continue;
    weight += atomWeight(atom.element, atom.mass) + atom.hCount * atomWeight("H");
  }
  return weight;
}

const openValences = (template: FragmentTemplate) => template.atoms.filter(atom => atom.element === OPEN_VALENCE).length;

/**
 * The Start here piece among fragments in the generator's order: the heaviest (fragmentWeight), ties to more
 * open valences, then to the earlier in that order. Null for one card (the game shows no Start here then).
 */
export function startHereIndex(templates: readonly FragmentTemplate[]): number | null {
  if (templates.length <= 1) return null;
  let best = 0;
  for (let index = 1; index < templates.length; index++) {
    const weight = fragmentWeight(templates[index]);
    const bestWeight = fragmentWeight(templates[best]);
    // Weights within a micro-dalton are equal (a sum of the same atoms in another order).
    if (weight > bestWeight + 1e-6 || (Math.abs(weight - bestWeight) <= 1e-6 && openValences(templates[index]) > openValences(templates[best]))) {
      best = index;
    }
  }
  return best;
}

// ---------------------------------------------------------------------------------------------------------
// Fragments for a set of cuts

export interface BuilderFragments {
  /** The cuts, sorted. */
  cuts: number[];
  /** The fragments as cut (atoms carry `source`, open valences the cut bond), Start here first, then the generator's order. */
  templates: FragmentTemplate[];
  /**
   * The same fragments read back from their SMILES by templateFromSmiles, as the game reads structures.js;
   * `readBack[i]` is `templates[i]`.
   */
  readBack: FragmentTemplate[];
  /** 0 when the first fragment is the Start here piece, null for one card. */
  startHere: 0 | null;
}

/** Put the piece holding a chosen target atom first; keep the existing Start here choice when it is not present. */
export function fragmentsStartingAtAtom(fragments: BuilderFragments, atom: number | undefined): BuilderFragments {
  if (atom === undefined || fragments.startHere === null) return fragments;
  const start = fragments.templates.findIndex(template => template.atoms.some(entry => entry.source === atom));
  if (start <= 0) return fragments;
  return {
    ...fragments,
    templates: [fragments.templates[start]!, ...fragments.templates.filter((_, index) => index !== start)],
    readBack: [fragments.readBack[start]!, ...fragments.readBack.filter((_, index) => index !== start)]
  };
}

export class CutError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CutError";
  }
}

/** The cuts as a sorted, duplicate-free list; throws a CutError for a bond that may not be cut. */
function checkedCuts(target: CutTarget, cuts: Iterable<number>): number[] {
  const sorted = [...new Set(cuts)].sort((a, b) => a - b);
  for (const bond of sorted) {
    const cuttable = isCuttableBond(target, bond);
    if (!cuttable.cuttable) throw new CutError(`bond ${bond}: ${cuttable.reason}`);
  }
  return sorted;
}

/**
 * The fragments a target falls into with exactly these bonds cut (fragmentsFromCuts), ordered as written:
 * the Start here piece first, the rest in the generator's deterministic order. Throws a CutError when a
 * cut is not cuttable, and when a fragment's SMILES cannot be read back.
 */
export function fragmentsForCuts(smiles: string, cuts: Iterable<number>): BuilderFragments {
  const target = cutTarget(smiles);
  const sorted = checkedCuts(target, cuts);
  const ordered = generatedOrder(target.molecule, fragmentsFromCuts(target.molecule, new Set(sorted)), smiles);
  const start = startHereIndex(ordered);
  const templates = start === null ? ordered : [ordered[start], ...ordered.filter((_, index) => index !== start)];
  const readBack = templates.map(template => {
    try {
      return templateFromSmiles(template.name, template.smiles);
    } catch (error) {
      throw new CutError(`fragment ${template.smiles} cannot be read back (${(error as Error).message})`);
    }
  });
  return { cuts: sorted, templates, readBack, startHere: start === null ? null : 0 };
}

// ---------------------------------------------------------------------------------------------------------
// The faithful check

export type FaithfulCheck =
  | { ok: true; fragments: BuilderFragments }
  /** `timedOut`: the deadline passed before the check could decide (CHECK_TIMED_OUT among the failures). */
  | { ok: false; failures: string[]; timedOut?: true };

const timedOut = (): FaithfulCheck => ({ ok: false, failures: [CHECK_TIMED_OUT], timedOut: true });

/** Bonds of a read-back fragment that OpenChemLib perceives as aromatic in its own SMILES (as "a1-a2" keys). */
function readBackAromatic(template: FragmentTemplate): Set<string> {
  const aromatic = new Set<string>();
  // fragmentsFromCuts writes every open valence as a bare '*' (generatedSmiles), and templateFromSmiles reads
  // exactly this string with '*' as xenon, so the atom indices agree.
  const molecule = OCL.Molecule.fromSmiles(template.smiles.replaceAll(OPEN_VALENCE, "[Xe]"));
  molecule.ensureHelperArrays(OCL.Molecule.cHelperRings);
  for (const bond of template.bonds) {
    const index = molecule.getBond(bond.a1, bond.a2);
    if (index >= 0 && molecule.isAromaticBond(index)) aromatic.add(`${Math.min(bond.a1, bond.a2)}-${Math.max(bond.a1, bond.a2)}`);
  }
  return aromatic;
}

const pairKey = (a: number, b: number) => `${Math.min(a, b)}-${Math.max(a, b)}`;

/**
 * An isomorphism from a cut fragment onto its read-back (generated atom index → read-back atom index), or
 * undefined: elements (open valences to open valences), charges, isotope masses and hydrogen counts equal,
 * the same bonds, of equal order or aromatic in both (the read-back may write another Kekulé form).
 */
function isomorphism(
  cut: FragmentTemplate, cutAromatic: ReadonlySet<string>, back: FragmentTemplate, backAromatic: ReadonlySet<string>, budget = 100_000
): number[] | undefined {
  if (cut.atoms.length !== back.atoms.length || cut.bonds.length !== back.bonds.length) return undefined;
  const adjacency = (template: FragmentTemplate, aromatic: ReadonlySet<string>) => {
    const map = template.atoms.map(() => new Map<number, { order: number; aromatic: boolean }>());
    for (const bond of template.bonds) {
      const entry = { order: bond.order, aromatic: aromatic.has(pairKey(bond.a1, bond.a2)) };
      map[bond.a1].set(bond.a2, entry);
      map[bond.a2].set(bond.a1, entry);
    }
    return map;
  };
  const cutBonds = adjacency(cut, cutAromatic);
  const backBonds = adjacency(back, backAromatic);
  const label = (template: FragmentTemplate, bonds: Map<number, unknown>[], index: number) => {
    const atom = template.atoms[index];
    return `${atom.element}|${atom.charge}|${atom.mass ?? 0}|${atom.hCount}|${bonds[index].size}`;
  };
  const cutLabels = cut.atoms.map((_, index) => label(cut, cutBonds, index));
  const backLabels = back.atoms.map((_, index) => label(back, backBonds, index));
  const map: number[] = Array(cut.atoms.length).fill(-1);
  const used = new Set<number>();
  let nodes = 0;
  const place = (k: number): boolean => {
    if (++nodes > budget) return false;
    if (k === cut.atoms.length) return true;
    for (let candidate = 0; candidate < back.atoms.length; candidate++) {
      if (used.has(candidate) || backLabels[candidate] !== cutLabels[k]) continue;
      let fits = true;
      for (const [neighbour, bond] of cutBonds[k]) {
        if (map[neighbour] < 0) continue;
        const other = backBonds[candidate].get(map[neighbour]);
        if (!other || !(other.order === bond.order || (other.aromatic && bond.aromatic))) {
          fits = false;
          break;
        }
      }
      if (!fits) continue;
      map[k] = candidate;
      used.add(candidate);
      if (place(k + 1)) return true;
      map[k] = -1;
      used.delete(candidate);
    }
    return false;
  };
  return place(0) ? map : undefined;
}

/**
 * Whether these cuts give fragments that are exactly the target taken apart, as the game will read them:
 * (a) every heavy atom of the target is in exactly one fragment; (b) every cut bond has exactly two
 * single-order open valences, one on each of its atoms, and there are no other open valences; (c) every bond
 * that is not cut is kept, with its order; (d) each fragment's SMILES reads back (templateFromSmiles) as the
 * same piece, charges, isotope masses and hydrogen counts included; (e) the game's fragment check finds the
 * read-back fragments `buildable`, never `undecided`; (f) joining the read-back fragments' open valences along
 * the bonds they were cut from gives the target, judged as the game judges an assembly (assembledGraphSolves):
 * first as a graph, then for real, by the game's own FragmentAssembly dealing the read-back cards and joining
 * every cut bond with its join, layout included (joinInTheGame).
 *
 * `deadline` (a `now()` time, limits.ts) bounds it: it is looked at between the steps and inside (e), and once it
 * has passed the result is `{ ok: false, timedOut: true }`, which is not cached. A result that decided is the
 * same whatever the deadline, and is cached.
 */
export function faithfulCheck(smiles: string, cuts: Iterable<number>, nodeBudget = NODE_BUDGET, deadline = Infinity): FaithfulCheck {
  const list = [...cuts];
  const key = JSON.stringify([smiles, [...new Set(list)].sort((a, b) => a - b), nodeBudget]);
  const cached = faithfulChecks.get(key);
  if (cached) return cached;
  if (now() >= deadline) return timedOut();
  const check = uncachedFaithfulCheck(smiles, list, nodeBudget, deadline);
  if (!check.ok && check.timedOut) return check;
  // A small cache: a tutor's taps, Done, and the tests repeat the same few sets.
  if (faithfulChecks.size >= 2000) faithfulChecks.delete(faithfulChecks.keys().next().value!);
  faithfulChecks.set(key, check);
  return check;
}

const faithfulChecks = new Map<string, FaithfulCheck>();

function uncachedFaithfulCheck(smiles: string, cuts: readonly number[], nodeBudget: number, deadline: number): FaithfulCheck {
  const late = () => now() >= deadline;
  let fragments: BuilderFragments;
  let target: CutTarget;
  try {
    target = cutTarget(smiles);
    fragments = fragmentsForCuts(smiles, cuts);
  } catch (error) {
    return { ok: false, failures: [(error as Error).message] };
  }
  if (late()) return timedOut();
  const { molecule } = target;
  const heavy = molecule.getAtoms();
  const cutSet = new Set(fragments.cuts);
  const failures: string[] = [];

  // (a)
  const home: ({ fragment: number; atom: number } | undefined)[] = Array(heavy).fill(undefined);
  fragments.templates.forEach((template, fragment) => template.atoms.forEach((atom, index) => {
    if (atom.element === OPEN_VALENCE) return;
    if (atom.source === undefined || atom.source < 0 || atom.source >= heavy) failures.push(`(a) fragment ${fragment + 1} has an atom that is not a target atom`);
    else if (home[atom.source]) failures.push(`(a) target atom ${atom.source} is in more than one fragment`);
    else home[atom.source] = { fragment, atom: index };
  }));
  home.forEach((entry, atom) => {
    if (!entry) failures.push(`(a) target atom ${atom} is in no fragment`);
  });

  // (b) and (c)
  const ports = new Map<number, { fragment: number; host: number; star: number; order: number }[]>();
  fragments.templates.forEach((template, fragment) => template.bonds.forEach(bond => {
    const star1 = template.atoms[bond.a1].element === OPEN_VALENCE;
    const star2 = template.atoms[bond.a2].element === OPEN_VALENCE;
    if (!star1 && !star2) return;
    const star = star1 ? bond.a1 : bond.a2;
    const host = star1 ? bond.a2 : bond.a1;
    if (bond.source === undefined || !cutSet.has(bond.source)) {
      failures.push(`(b) fragment ${fragment + 1} has an open valence that is not a cut bond`);
      return;
    }
    ports.set(bond.source, [...(ports.get(bond.source) ?? []), { fragment, host, star, order: bond.order }]);
  }));
  for (let bond = 0; bond < molecule.getBonds(); bond++) {
    const a1 = molecule.getBondAtom(0, bond);
    const a2 = molecule.getBondAtom(1, bond);
    if (cutSet.has(bond)) {
      const own = ports.get(bond) ?? [];
      const hosts = own.map(port => fragments.templates[port.fragment].atoms[port.host].source ?? -1).sort((a, b) => a - b);
      if (own.length !== 2 || own.some(port => port.order !== 1) || hosts[0] !== Math.min(a1, a2) || hosts[1] !== Math.max(a1, a2)) {
        failures.push(`(b) cut bond ${bond} does not have exactly two single open valences, one on each of its atoms`);
      }
      continue;
    }
    const h1 = home[a1];
    const h2 = home[a2];
    const kept = h1 && h2 && h1.fragment === h2.fragment && fragments.templates[h1.fragment].bonds.some(entry =>
      pairKey(entry.a1, entry.a2) === pairKey(h1.atom, h2.atom) && entry.order === molecule.getBondOrder(bond));
    if (!kept) failures.push(`(c) bond ${bond}, which is not cut, is not kept with its order`);
  }
  if (failures.length > 0) return { ok: false, failures };
  if (late()) return timedOut();

  // (d)
  const maps: number[][] = [];
  fragments.templates.forEach((template, fragment) => {
    const back = fragments.readBack[fragment];
    const cutAromatic = new Set<string>();
    for (const bond of template.bonds) {
      const s1 = template.atoms[bond.a1].source;
      const s2 = template.atoms[bond.a2].source;
      if (s1 === undefined || s2 === undefined) continue;
      const index = molecule.getBond(s1, s2);
      if (index >= 0 && molecule.isAromaticBond(index)) cutAromatic.add(pairKey(bond.a1, bond.a2));
    }
    const map = back.formula === template.formula ? isomorphism(template, cutAromatic, back, readBackAromatic(back)) : undefined;
    if (!map) failures.push(`(d) fragment ${template.smiles} does not read back as the same piece (charges, isotopes and hydrogens)`);
    else maps.push(map);
  });
  if (failures.length > 0) return { ok: false, failures };
  if (late()) return timedOut();

  // (e)
  const within = checkFragmentsWithin(smiles, fragments.readBack, nodeBudget, deadline);
  if (within.timedOut) return timedOut();
  const check = within.check;
  if (check.status !== "buildable") {
    failures.push(`(e) the game's fragment check finds them ${check.status}${check.status === "unbuildable" ? ` (${check.reason})` : ""}`);
    return { ok: false, failures };
  }

  // (f)
  const graph: AssembledGraph = {
    atoms: home.map((entry, atom) => {
      const back = fragments.readBack[entry!.fragment].atoms[maps[entry!.fragment][entry!.atom]];
      return { id: String(atom), element: back.element, charge: back.charge, ...(back.mass ? { mass: back.mass } : {}), hydrogens: back.hCount };
    }),
    bonds: []
  };
  for (let bond = 0; bond < molecule.getBonds(); bond++) {
    const a = molecule.getBondAtom(0, bond);
    const b = molecule.getBondAtom(1, bond);
    let order: number | undefined;
    if (cutSet.has(bond)) {
      const orders = ports.get(bond)!.map(port => {
        const back = fragments.readBack[port.fragment];
        const star = maps[port.fragment][port.star];
        return back.bonds.find(entry => entry.a1 === star || entry.a2 === star)?.order;
      });
      order = orders[0] === orders[1] ? orders[0] : undefined;
    } else {
      const h1 = home[a]!;
      const h2 = home[b]!;
      const back = fragments.readBack[h1.fragment];
      const m1 = maps[h1.fragment][h1.atom];
      const m2 = maps[h1.fragment][h2.atom];
      order = back.bonds.find(entry => pairKey(entry.a1, entry.a2) === pairKey(m1, m2))?.order;
    }
    if (order === undefined) {
      failures.push(`(f) bond ${bond} cannot be joined as cut`);
      return { ok: false, failures };
    }
    graph.bonds.push({ a, b, order });
  }
  if (late()) return timedOut();
  let solves = false;
  try {
    solves = assembledGraphSolves(smiles, graph);
  } catch {
    solves = false;
  }
  if (!solves) return { ok: false, failures: ["(f) joining the fragments along their cut bonds does not give the target"] };
  if (late()) return timedOut();
  const joined = joinInTheGame(smiles, fragments, [...ports.entries()].map(([bond, pair]) => ({
    bond, ends: pair.map(port => ({ fragment: port.fragment, star: maps[port.fragment][port.star] }))
  })));
  if (joined) return { ok: false, failures: [joined] };
  return { ok: true, fragments };
}

/**
 * The read-back cards dealt into the game's own FragmentAssembly, as Fragments mode deals them, and every cut
 * bond's two open valences joined with its join, layout included (a join the game refuses, such as one ChemDraft
 * cannot lay out without atoms overlapping, fails the check): joins that bring two pieces together first, in cut
 * bond order, then the ring closures, in cut bond order. The finished piece must be the target as the game
 * judges an assembly (assembledGraphSolves on structureGraph). Undefined when it is, else why not.
 */
function joinInTheGame(smiles: string, fragments: BuilderFragments,
  cuts: readonly { bond: number; ends: readonly { fragment: number; star: number }[] }[]): string | undefined {
  try {
    const assembly = new FragmentAssembly();
    assembly.load(fragments.readBack, DEFAULT_VIEW, fragments.startHere);
    if (assembly.notice) return `(f) the game cannot lay the cards out (${assembly.notice})`;
    const portOf = (end: { fragment: number; star: number }): PortRef | undefined => {
      const placed = assembly.fragments[end.fragment];
      const port = placed?.ports.find(entry => entry.starAtomId === placed.atomIds[end.star]);
      return port ? { fragmentId: placed.id, portId: port.id } : undefined;
    };
    const pairs = [...cuts].sort((a, b) => a.bond - b.bond).map(cut => ({ bond: cut.bond, refs: cut.ends.map(portOf) }));
    if (pairs.some(pair => pair.refs.length !== 2 || pair.refs.some(ref => !ref))) return "(f) a cut bond has no pair of open valences in the game";
    // Joins between two pieces first (a spanning tree, in cut bond order), then the ring closures.
    const group = fragments.readBack.map((_, index) => index);
    const root = (index: number): number => (group[index] === index ? index : (group[index] = root(group[index])));
    const tree: typeof pairs = [];
    const rings: typeof pairs = [];
    for (const pair of pairs) {
      const a = root(pair.refs[0]!.fragmentId);
      const b = root(pair.refs[1]!.fragmentId);
      if (a === b) rings.push(pair);
      else {
        group[a] = b;
        tree.push(pair);
      }
    }
    for (const pair of [...tree, ...rings]) {
      if (!assembly.join(pair.refs[0]!, pair.refs[1]!)) {
        return `(f) the game refuses to join the open valences of cut bond ${pair.bond}${assembly.notice ? ` (${assembly.notice})` : ""}`;
      }
    }
    if (assembly.molecules.length !== 1 || assembly.fragments.some(fragment => fragment.ports.some(port => !port.connectedTo))) {
      return "(f) joining every cut bond in the game does not give one finished piece";
    }
    if (fragments.readBack.length === 1) assembly.makeCurrent(0);
    const graph = assembly.structureGraph();
    if (!graph || !assembledGraphSolves(smiles, graph)) return "(f) the piece the game joins is not the target";
    return undefined;
  } catch (error) {
    return `(f) the game's assembly fails (${(error as Error).message})`;
  }
}

// ---------------------------------------------------------------------------------------------------------
// Default cuts and taps

export interface DefaultCuts {
  cuts: number[];
  /** Whether the generator's cuts had to be reduced until the faithful check passed. */
  adjusted: boolean;
  fragments: BuilderFragments;
}

/**
 * Default cuts within a time budget: `{ status: "cuts", ... }`, or `{ status: "none", reason }` with
 * - TOO_MANY_WAYS (`timedOut: true`) when the budget ran out first: the tile starts uncut and the tutor marks the cuts;
 * - NOT_CUTTABLE_REFUSAL when not even the uncut target passes (it cannot be offered);
 * - the target's own refusal (an unreadable SMILES, TOO_LARGE_FOR_SET).
 */
export type DefaultCutsOutcome =
  | ({ status: "cuts" } & DefaultCuts)
  | { status: "none"; reason: string; timedOut: boolean };

/**
 * The default cuts: the generator's grouping (generateFragments) with every cut that is not cuttable
 * removed. If those fail the faithful check, cuts are removed highest bond index first, each at most once,
 * until it passes (`adjusted`). Every check and retry shares one budget of `budgetMs` (CHECK_BUDGET_MS).
 */
export function defaultCutsWithin(smiles: string, budgetMs = CHECK_BUDGET_MS): DefaultCutsOutcome {
  const deadline = now() + budgetMs;
  let target: CutTarget;
  try {
    target = cutTarget(smiles);
  } catch (error) {
    return { status: "none", reason: (error as Error).message, timedOut: false };
  }
  if (heavyAtomCount(target.molecule) === 0) return { status: "none", reason: HYDROGEN_ONLY_REFUSAL, timedOut: false };
  const cuts = [...generatedCuts(target.molecule)].filter(bond => isCuttableBond(target, bond).cuttable).sort((a, b) => a - b);
  let check = faithfulCheck(smiles, cuts, NODE_BUDGET, deadline);
  let adjusted = false;
  while (!check.ok && !check.timedOut && cuts.length > 0) {
    cuts.pop();
    adjusted = true;
    check = faithfulCheck(smiles, cuts, NODE_BUDGET, deadline);
  }
  if (check.ok) return { status: "cuts", cuts: check.fragments.cuts, adjusted, fragments: check.fragments };
  return check.timedOut
    ? { status: "none", reason: TOO_MANY_WAYS, timedOut: true }
    : { status: "none", reason: NOT_CUTTABLE_REFUSAL, timedOut: false };
}

/**
 * defaultCutsWithin, synchronously, as the default cuts alone: undefined when there are none (no time, not
 * cuttable even uncut, or a refused target). Kept for tests; the page asks the worker (checksClient.ts).
 */
export function defaultCuts(smiles: string, budgetMs = CHECK_BUDGET_MS): DefaultCuts | undefined {
  const outcome = defaultCutsWithin(smiles, budgetMs);
  return outcome.status === "cuts" ? { cuts: outcome.cuts, adjusted: outcome.adjusted, fragments: outcome.fragments } : undefined;
}

/** A tap's or a set of cuts' verdict. `timedOut`: the reason is CHECK_TOO_LONG. */
export type ToggleResult = { ok: true; cuts: number[]; fragments: BuilderFragments } | { ok: false; reason: string; timedOut?: true };

/**
 * Whether exactly these cuts may stand (a restored draft's, or the cuts a tap gives): every one cuttable and the
 * faithful check passing within `budgetMs`. A refusal gives the first uncuttable bond's reason, CANNOT_JOIN, or
 * CHECK_TOO_LONG.
 */
export function checkCuts(smiles: string, cuts: readonly number[], budgetMs = CHECK_BUDGET_MS): ToggleResult {
  const deadline = now() + budgetMs;
  let target: CutTarget;
  try {
    target = cutTarget(smiles);
  } catch (error) {
    return { ok: false, reason: (error as Error).message };
  }
  for (const bond of cuts) {
    const cuttable = isCuttableBond(target, bond);
    if (!cuttable.cuttable) return { ok: false, reason: cuttable.reason };
  }
  const check = faithfulCheck(smiles, cuts, NODE_BUDGET, deadline);
  if (check.ok) return { ok: true, cuts: check.fragments.cuts, fragments: check.fragments };
  return check.timedOut ? { ok: false, reason: CHECK_TOO_LONG, timedOut: true } : { ok: false, reason: CANNOT_JOIN };
}

/** A tap on a bond: the cuts with it toggled when the result is cuttable and passes the faithful check within `budgetMs`, else why not. */
export function toggleCut(smiles: string, cuts: readonly number[], bond: number, budgetMs = CHECK_BUDGET_MS): ToggleResult {
  let target: CutTarget;
  try {
    target = cutTarget(smiles);
  } catch (error) {
    return { ok: false, reason: (error as Error).message };
  }
  const cuttable = isCuttableBond(target, bond);
  if (!cuttable.cuttable) return { ok: false, reason: cuttable.reason };
  return checkCuts(smiles, cuts.includes(bond) ? cuts.filter(entry => entry !== bond) : [...cuts, bond], budgetMs);
}
