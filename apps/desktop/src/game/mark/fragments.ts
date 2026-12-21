/**
 * Fragments for Mark Elliott's fragment-assembly mode (nmr_match_unified_h_nmr_structure_elucidation_v7):
 * pieces of a target molecule whose cut bonds are open valences drawn as '*'. A problem either lists its
 * fragments as SMILES with '*' (structures.js) or has them generated here from its SMILES. OpenChemLib
 * reads every SMILES; an open valence is parsed as a placeholder element and turned back into '*'.
 *
 * Generated fragments: one per heavy atom with its hydrogens, except that a carbonyl C=O, a nitrile C#N,
 * a nitro group (N with its terminal O atoms) and an aromatic ring with its ring hydrogens (benzene as one
 * C6Hn piece) stay whole. In an acid or ester only the C=O stays merged; the single-bonded O is its own
 * fragment. Each cut bond becomes one open valence of the same order on both of its atoms. Charges and
 * isotope labels ([13CH3]) stay on their atoms.
 *
 * Fragments mode builds no stereochemistry: a template has no E/Z and no tetrahedral configuration. A
 * structures.js fragment that writes one ('/', '\' or '@') is read with it ignored (`statedStereo` says
 * so, and the page says it was ignored); a target that states one is Draw-only (fragmentsSupportTarget).
 *
 * Fragments carry no coordinates: assembly.ts makes each one a ChemDraft molecule laid out by ChemDraft.
 */
import * as OCL from "openchemlib";
import { formulaFromCounts } from "./molecule";

export const OPEN_VALENCE = "*";
/** OpenChemLib has no open-valence atom in a molecule; '*' is parsed and written as this element. */
const PLACEHOLDER = "Xe";
const PLACEHOLDER_ATOMIC_NO = 54;

export interface FragmentAtom {
  /** Element symbol, or '*' for an open valence. */
  element: string;
  charge: number;
  /** Isotope mass number (13 for [13CH3]); absent for natural abundance. */
  mass?: number;
  /**
   * Implicit hydrogens on the atom, from OpenChemLib (0 for an open valence): hydrogens that are atoms of
   * the fragment ([2H] bonded to it) are not counted again here.
   */
  hCount: number;
  /** Generated fragments: the target atom this atom is. */
  source?: number;
}

export interface FragmentBond {
  a1: number;
  a2: number;
  /** Kekulé bond order 1-3. */
  order: number;
  /** Generated fragments, open-valence bonds: the target bond that was cut. */
  source?: number;
}

export interface FragmentTemplate {
  name: string;
  /** SMILES with '*' for each open valence. */
  smiles: string;
  formula: string;
  atoms: FragmentAtom[];
  bonds: FragmentBond[];
  /** The fragment's SMILES wrote a configuration ('/', '\' or '@'), which was ignored. */
  statedStereo?: true;
}

/** One entry of a problem's `fragments` list in structures.js. */
export interface FragmentDefinition {
  name?: string;
  smiles: string;
  formula?: string;
  openValencies?: number;
}

/** An open valence as a bracket atom: [*], or [*:n] with an atom map number. Nothing else ([*+], [*oops]) is one. */
const BRACKET_STAR = /^\*(?::\d+)?$/;

/**
 * Why a SMILES's brackets or branches do not balance ('CC(' is read by OpenChemLib as ethane, so it is
 * refused before it is read), or undefined. Also refuses an empty branch "()".
 */
export function smilesStructureError(smiles: string): string | undefined {
  let depth = 0;
  for (let i = 0; i < smiles.length; i++) {
    const ch = smiles[i];
    if (ch === "[") {
      const close = smiles.indexOf("]", i);
      if (close < 0) return `Unclosed '[' in SMILES ${smiles}`;
      if (smiles.slice(i + 1, close).includes("[")) return `Nested '[' in SMILES ${smiles}`;
      i = close;
    } else if (ch === "]") {
      return `Unmatched ']' in SMILES ${smiles}`;
    } else if (ch === "(") {
      if (smiles[i + 1] === ")") return `Empty branch '()' in SMILES ${smiles}`;
      depth++;
    } else if (ch === ")" && --depth < 0) {
      return `Unmatched ')' in SMILES ${smiles}`;
    }
  }
  return depth !== 0 ? `Unclosed '(' in SMILES ${smiles}` : undefined;
}

/**
 * Replace each '*', '[*]' or '[*:n]' atom of a SMILES with the placeholder element. Throws on unbalanced
 * brackets or parentheses, on any other bracket atom starting with '*' (a charged or malformed open
 * valence), and on a SMILES that already uses the placeholder element.
 */
function placeholderSmiles(smiles: string): string {
  const error = smilesStructureError(smiles);
  if (error) throw new Error(error);
  let out = "";
  for (let i = 0; i < smiles.length; i++) {
    const ch = smiles[i];
    if (ch === "[") {
      const close = smiles.indexOf("]", i);
      const content = smiles.slice(i + 1, close);
      if (/^\d*Xe/.test(content)) throw new Error(`SMILES ${smiles} may not contain xenon`);
      if (content.startsWith(OPEN_VALENCE) && !BRACKET_STAR.test(content)) {
        throw new Error(`[${content}] in SMILES ${smiles} is not an open valence: write * or [*]`);
      }
      out += content.startsWith(OPEN_VALENCE) ? `[${PLACEHOLDER}]` : `[${content}]`;
      i = close;
    } else {
      out += ch === OPEN_VALENCE ? `[${PLACEHOLDER}]` : ch;
    }
  }
  return out;
}

/** Hill formula of a fragment's real atoms, hydrogens included; open valences are not counted. */
function fragmentFormula(atoms: readonly FragmentAtom[]): string {
  const counts: Record<string, number> = {};
  for (const atom of atoms) {
    if (atom.element === OPEN_VALENCE) continue;
    counts[atom.element] = (counts[atom.element] ?? 0) + 1;
    if (atom.hCount > 0) counts.H = (counts.H ?? 0) + atom.hCount;
  }
  return formulaFromCounts(counts);
}

function openValenceName(formula: string, openValences: number): string {
  return `${formula} (${openValences} open valenc${openValences === 1 ? "y" : "ies"})`;
}

/**
 * The hydrogens on an atom that are not atoms of their own in the fragment: OpenChemLib's total count less
 * the hydrogen atoms (a [2H] label) bonded to it among the atoms a fragment keeps (the first getAtoms()).
 */
function unrepresentedHydrogens(molecule: OCL.Molecule, atom: number): number {
  let kept = 0;
  for (let i = 0; i < molecule.getAllConnAtoms(atom); i++) {
    const neighbour = molecule.getConnAtom(atom, i);
    if (neighbour < molecule.getAtoms() && molecule.getAtomicNo(neighbour) === 1) kept++;
  }
  return Math.max(0, molecule.getAllHydrogens(atom) - kept);
}

const STAR_TEXT = String.raw`(?:\*|\[\*(?::\d+)?\])`;
const HYDROGEN_TEXT = String.raw`(?:\[H\]|H)`;
/**
 * A hydrogen fragment as Mark's banks may write it: [H]*, [H][*], [H](*), *[H], [H][*:1], or his parser's
 * bare H*. Only a neutral H on a neutral open valence: [H+]*, [H][*+] and [H][*oops] are not one (they are
 * read as ordinary fragments, and refused there).
 */
const HYDROGEN_FRAGMENT = new RegExp(`^(?:${HYDROGEN_TEXT}-?(?:\\(-?${STAR_TEXT}\\)|${STAR_TEXT})|${STAR_TEXT}-?${HYDROGEN_TEXT})$`);

/** Whether a fragment SMILES is one hydrogen atom with one single open valence (Mark's H fragment). */
export function isHydrogenFragmentSmiles(smiles: string): boolean {
  return HYDROGEN_FRAGMENT.test(smiles.trim());
}

/**
 * Mark's isHydrogenFragment (v17.7): a fragment whose only real atom is a hydrogen (no isotope label: a
 * [2H] is deuterium, never a filler) with exactly one open valence, single.
 */
export function isHydrogenTemplate(template: FragmentTemplate): boolean {
  const real = template.atoms.filter(atom => atom.element !== OPEN_VALENCE);
  const stars = template.atoms.filter(atom => atom.element === OPEN_VALENCE).length;
  return real.length === 1 && real[0].element === "H" && real[0].mass === undefined && real[0].charge === 0 && stars === 1 &&
    template.bonds.length === 1 && template.bonds[0].order === 1;
}

/** Whether atoms 0..count-1 and the bonds between them form one connected graph. */
function connected(count: number, bonds: readonly FragmentBond[]): boolean {
  if (count <= 1) return true;
  const seen = new Set([0]);
  const queue = [0];
  while (queue.length > 0) {
    const atom = queue.shift()!;
    for (const bond of bonds) {
      const other = bond.a1 === atom ? bond.a2 : bond.a2 === atom ? bond.a1 : -1;
      if (other >= 0 && !seen.has(other)) {
        seen.add(other);
        queue.push(other);
      }
    }
  }
  return seen.size === count;
}

/**
 * A fragment from a SMILES with '*' open valences (a structures.js `fragments` entry). A hydrogen fragment
 * ([H]*: isHydrogenFragmentSmiles) is one H atom on one single open valence; OpenChemLib would fold that
 * hydrogen away, so it is read from its text.
 */
export function templateFromSmiles(name: string, smiles: string): FragmentTemplate {
  if (isHydrogenFragmentSmiles(smiles)) {
    const atoms: FragmentAtom[] = [{ element: "H", charge: 0, hCount: 0 }, { element: OPEN_VALENCE, charge: 0, hCount: 0 }];
    return { name, smiles, formula: "H", atoms, bonds: [{ a1: 0, a2: 1, order: 1 }] };
  }
  const molecule = OCL.Molecule.fromSmiles(placeholderSmiles(smiles));
  molecule.ensureHelperArrays(OCL.Molecule.cHelperRings);
  const heavy = molecule.getAtoms();
  if (heavy === 0) throw new Error(`Fragment SMILES ${smiles} has no atoms`);
  const atoms: FragmentAtom[] = [];
  for (let atom = 0; atom < heavy; atom++) {
    const isStar = molecule.getAtomicNo(atom) === PLACEHOLDER_ATOMIC_NO;
    if (isStar && molecule.getConnAtoms(atom) !== 1) {
      throw new Error(`Each '*' in fragment ${smiles} must be bonded to exactly one atom`);
    }
    atoms.push({
      element: isStar ? OPEN_VALENCE : molecule.getAtomLabel(atom),
      charge: isStar ? 0 : molecule.getAtomCharge(atom),
      ...(!isStar && molecule.getAtomMass(atom) ? { mass: molecule.getAtomMass(atom) } : {}),
      hCount: isStar ? 0 : unrepresentedHydrogens(molecule, atom)
    });
  }
  if (atoms.every(atom => atom.element === OPEN_VALENCE)) throw new Error(`Fragment SMILES ${smiles} has only open valences`);
  const bonds: FragmentBond[] = [];
  for (let bond = 0; bond < molecule.getBonds(); bond++) {
    const a1 = molecule.getBondAtom(0, bond);
    const a2 = molecule.getBondAtom(1, bond);
    if (a1 >= heavy || a2 >= heavy) continue;
    if (atoms[a1].element === OPEN_VALENCE && atoms[a2].element === OPEN_VALENCE) {
      throw new Error(`Fragment ${smiles} bonds two '*' together`);
    }
    bonds.push({ a1, a2, order: Math.min(3, Math.max(1, molecule.getBondOrder(bond))) });
  }
  // A card is one piece: a fragment of several separate molecules (O*.N*) would be one card whose parts
  // could come apart into two pieces, which the game cannot follow.
  if (!connected(atoms.length, bonds)) throw new Error(`Fragment ${smiles} is several separate pieces; each card must be one connected fragment`);
  return { name, smiles, formula: fragmentFormula(atoms), atoms, bonds, ...(writesStereo(smiles) ? { statedStereo: true as const } : {}) };
}

/** Whether a SMILES writes a configuration: a '/' or '\' bond, or '@' in a bracket atom. */
export function writesStereo(smiles: string): boolean {
  return /[/\\]|\[[^\]]*@/.test(smiles);
}

class UnionFind {
  private readonly parent: number[];
  constructor(size: number) {
    this.parent = Array.from({ length: size }, (_, index) => index);
  }
  find(x: number): number {
    while (this.parent[x] !== x) {
      this.parent[x] = this.parent[this.parent[x]];
      x = this.parent[x];
    }
    return x;
  }
  union(a: number, b: number): void {
    const ra = this.find(a);
    const rb = this.find(b);
    if (ra !== rb) this.parent[Math.max(ra, rb)] = Math.min(ra, rb);
  }
}

/** Which heavy atoms of the target stay together in one fragment (see the module comment). */
function fragmentGroups(molecule: OCL.Molecule): number[] {
  const atoms = molecule.getAtoms();
  const groups = new UnionFind(atoms);
  const label = (atom: number) => molecule.getAtomLabel(atom);
  for (let bond = 0; bond < molecule.getBonds(); bond++) {
    const a1 = molecule.getBondAtom(0, bond);
    const a2 = molecule.getBondAtom(1, bond);
    const pair = [label(a1), label(a2)].sort().join("");
    const order = molecule.getBondOrder(bond);
    if (molecule.isAromaticBond(bond)) groups.union(a1, a2);
    else if (order === 2 && pair === "CO") groups.union(a1, a2);
    else if (order === 3 && pair === "CN") groups.union(a1, a2);
  }
  for (let atom = 0; atom < atoms; atom++) {
    if (label(atom) !== "N") continue;
    const terminalOxygens: number[] = [];
    for (let i = 0; i < molecule.getConnAtoms(atom); i++) {
      const other = molecule.getConnAtom(atom, i);
      if (label(other) === "O" && molecule.getConnAtoms(other) === 1) terminalOxygens.push(other);
    }
    if (terminalOxygens.length >= 2) for (const oxygen of terminalOxygens) groups.union(atom, oxygen);
  }
  return Array.from({ length: atoms }, (_, atom) => groups.find(atom));
}

/** SMILES of a generated fragment: OpenChemLib's, with the placeholder written back as '*'. */
function generatedSmiles(atoms: readonly FragmentAtom[], bonds: readonly FragmentBond[]): string {
  const molecule = new OCL.Molecule(atoms.length, Math.max(1, bonds.length));
  for (const atom of atoms) {
    const index = molecule.addAtom(atom.element === OPEN_VALENCE ? PLACEHOLDER_ATOMIC_NO : OCL.Molecule.getAtomicNoFromLabel(atom.element));
    if (atom.charge) molecule.setAtomCharge(index, atom.charge);
    if (atom.mass) molecule.setAtomMass(index, atom.mass);
  }
  for (const bond of bonds) molecule.setBondOrder(molecule.addBond(bond.a1, bond.a2), bond.order);
  return molecule.toIsomericSmiles().replaceAll(`[${PLACEHOLDER}]`, OPEN_VALENCE);
}

/** 32-bit FNV-1a hash of a string (the per-puzzle shuffle seed). */
function hashString(text: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

/** mulberry32: a small deterministic PRNG. */
function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Fisher-Yates shuffle seeded by a key, so a puzzle always deals its fragments in the same order. */
export function deterministicShuffle<T>(items: readonly T[], key: string): T[] {
  const result = [...items];
  const random = seededRandom(hashString(key));
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

/**
 * The fragments a prepared target (OpenChemLib, explicit hydrogens removed, ring helpers made) falls into
 * when exactly the bonds in `cutBonds` are cut: one fragment per connected piece of the uncut bonds, in the
 * order of each piece's lowest atom index, its atoms in index order. Every cut bond becomes one open valence
 * of its order on each of its two atoms, also when both atoms stay in one piece (a ring opened by one cut:
 * that piece gets both open valences, `*CCCCCC*`). Every bond that is not cut is kept. Atoms carry their
 * target atom index in `source` and open-valence bonds the target bond they cut.
 */
export function fragmentsFromCuts(molecule: OCL.Molecule, cutBonds: ReadonlySet<number>): FragmentTemplate[] {
  const heavy = molecule.getAtoms();
  const pieces = new UnionFind(heavy);
  for (let bond = 0; bond < molecule.getBonds(); bond++) {
    const a1 = molecule.getBondAtom(0, bond);
    const a2 = molecule.getBondAtom(1, bond);
    if (a1 < heavy && a2 < heavy && !cutBonds.has(bond)) pieces.union(a1, a2);
  }
  const group = Array.from({ length: heavy }, (_, atom) => pieces.find(atom));
  const roots = [...new Set(group)];
  return roots.map(root => {
    const members = Array.from({ length: heavy }, (_, atom) => atom).filter(atom => group[atom] === root);
    const local = new Map<number, number>();
    const atoms: FragmentAtom[] = members.map((atom, index) => {
      local.set(atom, index);
      return {
        element: molecule.getAtomLabel(atom),
        charge: molecule.getAtomCharge(atom),
        ...(molecule.getAtomMass(atom) ? { mass: molecule.getAtomMass(atom) } : {}),
        hCount: unrepresentedHydrogens(molecule, atom),
        source: atom
      };
    });
    const bonds: FragmentBond[] = [];
    const openValence = (host: number, order: number, bond: number) => {
      atoms.push({ element: OPEN_VALENCE, charge: 0, hCount: 0 });
      bonds.push({ a1: host, a2: atoms.length - 1, order, source: bond });
    };
    for (let bond = 0; bond < molecule.getBonds(); bond++) {
      const a1 = molecule.getBondAtom(0, bond);
      const a2 = molecule.getBondAtom(1, bond);
      const in1 = local.has(a1);
      const in2 = local.has(a2);
      const order = molecule.getBondOrder(bond);
      if (in1 && in2 && !cutBonds.has(bond)) {
        bonds.push({ a1: local.get(a1)!, a2: local.get(a2)!, order });
      } else if (in1 && in2) {
        openValence(local.get(a1)!, order, bond);
        openValence(local.get(a2)!, order, bond);
      } else if (in1 || in2) {
        openValence(local.get(in1 ? a1 : a2)!, order, bond);
      }
    }
    const formula = fragmentFormula(atoms);
    const openValences = atoms.filter(atom => atom.element === OPEN_VALENCE).length;
    return { name: openValenceName(formula, openValences), smiles: generatedSmiles(atoms, bonds), formula, atoms, bonds };
  });
}

/** A target SMILES read as fragmentsFromCuts and generateFragments number it: explicit hydrogens removed, ring helpers made. */
export function preparedTarget(smiles: string): OCL.Molecule {
  const molecule = OCL.Molecule.fromSmiles(smiles);
  molecule.removeExplicitHydrogens();
  molecule.ensureHelperArrays(OCL.Molecule.cHelperRings);
  return molecule;
}

/** The bonds generateFragments cuts: every bond between two of its groups (see the module comment). */
export function generatedCuts(molecule: OCL.Molecule): Set<number> {
  const group = fragmentGroups(molecule);
  const cuts = new Set<number>();
  for (let bond = 0; bond < molecule.getBonds(); bond++) {
    if (group[molecule.getBondAtom(0, bond)] !== group[molecule.getBondAtom(1, bond)]) cuts.add(bond);
  }
  return cuts;
}

/**
 * The deal order of fragments cut from a target: the fragment holding the first atom other than hydrogen
 * comes first, the rest follow in a deterministic shuffle keyed by the SMILES. `templates` are
 * fragmentsFromCuts's, in its order.
 */
export function generatedOrder(molecule: OCL.Molecule, templates: readonly FragmentTemplate[], smiles: string): FragmentTemplate[] {
  const heavy = molecule.getAtoms();
  const first = Math.max(0, Array.from({ length: heavy }, (_, atom) => atom).findIndex(atom => molecule.getAtomicNo(atom) !== 1));
  const primaryIndex = Math.max(0, templates.findIndex(template => template.atoms.some(atom => atom.source === first)));
  const primary = templates[primaryIndex];
  return [primary, ...deterministicShuffle(templates.filter((_, index) => index !== primaryIndex), smiles)];
}

/**
 * Fragments of a target SMILES. The fragment holding the SMILES's first atom other than hydrogen comes
 * first (a [2H] written first is not taken for it; the order is only the deal's, no card is special in play); the rest follow in a deterministic per-SMILES shuffle. Generated atoms carry their
 * target atom index in `source` and open-valence bonds the target bond they cut.
 */
export function generateFragments(smiles: string): FragmentTemplate[] {
  const molecule = preparedTarget(smiles);
  if (molecule.getAtoms() === 0) throw new Error(`SMILES ${smiles} has no atoms`);
  return generatedOrder(molecule, fragmentsFromCuts(molecule, generatedCuts(molecule)), smiles);
}

const supportedTargets = new Map<string, boolean>();

/**
 * Whether Fragments mode can be given a target. Fragments build no stereochemistry, so a target that states
 * any (an E or Z double bond, or a configured stereocentre: OpenChemLib perceives a parity from what the
 * SMILES writes) is Draw-only. A target that states none is supported, stereogenic or not (CC=CC): its
 * identity has no configuration, and neither has an assembly's. An unreadable target is not supported.
 * Cached per SMILES.
 */
export function fragmentsSupportTarget(smiles: string): boolean {
  let supported = supportedTargets.get(smiles);
  if (supported === undefined) {
    supported = !statesStereo(smiles);
    supportedTargets.set(smiles, supported);
  }
  return supported;
}

/** Whether a SMILES states a configuration OpenChemLib keeps (true for an unreadable SMILES). */
function statesStereo(smiles: string): boolean {
  try {
    const molecule = OCL.Molecule.fromSmiles(smiles);
    molecule.ensureHelperArrays(OCL.Molecule.cHelperParities);
    for (let atom = 0; atom < molecule.getAtoms(); atom++) {
      const parity = molecule.getAtomParity(atom);
      if (parity === OCL.Molecule.cAtomParity1 || parity === OCL.Molecule.cAtomParity2) return true;
    }
    for (let bond = 0; bond < molecule.getBonds(); bond++) {
      // A double bond in a ring of up to seven atoms is cis whatever is written: it states no choice.
      if (molecule.isSmallRingBond(bond)) continue;
      const parity = molecule.getBondParity(bond);
      if (parity === OCL.Molecule.cBondParityEor1 || parity === OCL.Molecule.cBondParityZor2) return true;
    }
    return false;
  } catch {
    return true;
  }
}

export interface FragmentSource {
  smiles: string;
  fragments?: readonly FragmentDefinition[];
}

const fragmentCache = new Map<string, FragmentTemplate[]>();

/** A problem's fragments: its own list when it has one (Mark's structures.js), else generated. */
export function fragmentsForProblem(problem: FragmentSource): FragmentTemplate[] {
  const key = JSON.stringify([problem.smiles, problem.fragments ?? null]);
  let templates = fragmentCache.get(key);
  if (!templates) {
    templates = problem.fragments && problem.fragments.length > 0
      ? problem.fragments.map((definition, index) =>
        templateFromSmiles(definition.name || `Fragment ${index + 1}`, definition.smiles))
      : generateFragments(problem.smiles);
    // No fragment is special, but a set of nothing but hydrogen has no structure to write.
    if (templates.length > 0 && templates.every(template => template.atoms.every(atom => atom.element === OPEN_VALENCE || atom.element === "H"))) {
      throw new Error("its fragments have no atom but hydrogen, which Fragments mode cannot build on");
    }
    fragmentCache.set(key, templates);
  }
  return templates;
}
