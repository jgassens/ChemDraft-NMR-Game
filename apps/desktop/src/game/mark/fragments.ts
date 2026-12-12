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
 */
import * as OCL from "openchemlib";
import { BOND_LEN, formulaFromCounts } from "./molecule";
import { isSolved } from "./solved";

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
  /** Hydrogens on the atom, from OpenChemLib (0 for an open valence). */
  hCount: number;
  /** Mark's local layout coordinates, canvas pixels around the fragment's centre. */
  lx: number;
  ly: number;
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
}

/** One entry of a problem's `fragments` list in structures.js. */
export interface FragmentDefinition {
  name?: string;
  smiles: string;
  formula?: string;
  openValencies?: number;
}

/**
 * Replace each '*' or '[*...]' atom of a SMILES with the placeholder element. Throws on unbalanced
 * brackets or parentheses and on a SMILES that already uses the placeholder element.
 */
function placeholderSmiles(smiles: string): string {
  let out = "";
  let depth = 0;
  for (let i = 0; i < smiles.length; i++) {
    const ch = smiles[i];
    if (ch === "[") {
      const close = smiles.indexOf("]", i);
      if (close < 0) throw new Error(`Unclosed '[' in SMILES ${smiles}`);
      const content = smiles.slice(i + 1, close);
      if (content.includes("[")) throw new Error(`Nested '[' in SMILES ${smiles}`);
      if (/^\d*Xe/.test(content)) throw new Error(`SMILES ${smiles} may not contain xenon`);
      out += content.startsWith(OPEN_VALENCE) ? `[${PLACEHOLDER}]` : `[${content}]`;
      i = close;
    } else if (ch === "]") {
      throw new Error(`Unmatched ']' in SMILES ${smiles}`);
    } else if (ch === OPEN_VALENCE) {
      out += `[${PLACEHOLDER}]`;
    } else {
      if (ch === "(") depth++;
      if (ch === ")" && --depth < 0) throw new Error(`Unmatched ')' in SMILES ${smiles}`);
      out += ch;
    }
  }
  if (depth !== 0) throw new Error(`Unclosed '(' in SMILES ${smiles}`);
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

/** A fragment from a SMILES with '*' open valences (a structures.js `fragments` entry). */
export function templateFromSmiles(name: string, smiles: string): FragmentTemplate {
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
      hCount: isStar ? 0 : molecule.getAllHydrogens(atom),
      lx: 0,
      ly: 0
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
  computeLocalLayout(atoms, bonds);
  return { name, smiles, formula: fragmentFormula(atoms), atoms, bonds };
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
 * Fragments of a target SMILES. The fragment holding the SMILES's first heavy atom comes first (the
 * primary fragment); the rest follow in a deterministic per-SMILES shuffle. Generated atoms carry their
 * target atom index in `source` and open-valence bonds the target bond they cut.
 */
export function generateFragments(smiles: string): FragmentTemplate[] {
  const molecule = OCL.Molecule.fromSmiles(smiles);
  molecule.removeExplicitHydrogens();
  molecule.ensureHelperArrays(OCL.Molecule.cHelperRings);
  const heavy = molecule.getAtoms();
  if (heavy === 0) throw new Error(`SMILES ${smiles} has no atoms`);
  const group = fragmentGroups(molecule);
  const roots = [...new Set(group)];
  const templates = roots.map(root => {
    const members = Array.from({ length: heavy }, (_, atom) => atom).filter(atom => group[atom] === root);
    const local = new Map<number, number>();
    const atoms: FragmentAtom[] = members.map((atom, index) => {
      local.set(atom, index);
      return {
        element: molecule.getAtomLabel(atom),
        charge: molecule.getAtomCharge(atom),
        ...(molecule.getAtomMass(atom) ? { mass: molecule.getAtomMass(atom) } : {}),
        hCount: molecule.getAllHydrogens(atom),
        lx: 0,
        ly: 0,
        source: atom
      };
    });
    const bonds: FragmentBond[] = [];
    for (let bond = 0; bond < molecule.getBonds(); bond++) {
      const a1 = molecule.getBondAtom(0, bond);
      const a2 = molecule.getBondAtom(1, bond);
      const in1 = local.has(a1);
      const in2 = local.has(a2);
      const order = molecule.getBondOrder(bond);
      if (in1 && in2) {
        bonds.push({ a1: local.get(a1)!, a2: local.get(a2)!, order });
      } else if (in1 || in2) {
        const host = local.get(in1 ? a1 : a2)!;
        atoms.push({ element: OPEN_VALENCE, charge: 0, hCount: 0, lx: 0, ly: 0 });
        bonds.push({ a1: host, a2: atoms.length - 1, order, source: bond });
      }
    }
    computeLocalLayout(atoms, bonds);
    const formula = fragmentFormula(atoms);
    const openValences = atoms.filter(atom => atom.element === OPEN_VALENCE).length;
    return { name: openValenceName(formula, openValences), smiles: generatedSmiles(atoms, bonds), formula, atoms, bonds };
  });
  const primaryIndex = roots.indexOf(group[0]);
  const primary = templates[primaryIndex];
  return [primary, ...deterministicShuffle(templates.filter((_, index) => index !== primaryIndex), smiles)];
}

const stereoReproducible = new Map<string, boolean>();

/**
 * Whether Fragments mode can build a structure with the target's identity. An assembly has no wedges and
 * no say over double-bond geometry (its layout fixes E or Z by chance), so it cannot reproduce a target
 * with a stereo double bond outside a small ring (E, Z or unspecified), nor configured stereocentres
 * beyond what the identity accepts without one (a lone stereocentre). Decided by the identity itself: the
 * target with every stereo element removed must still solve it. An unreadable target counts as not
 * reproducible. Cached per SMILES.
 */
export function fragmentsCanReproduceStereo(smiles: string): boolean {
  let reproducible = stereoReproducible.get(smiles);
  if (reproducible === undefined) {
    reproducible = stereoSurvivesAssembly(smiles);
    stereoReproducible.set(smiles, reproducible);
  }
  return reproducible;
}

function stereoSurvivesAssembly(smiles: string): boolean {
  try {
    const molecule = OCL.Molecule.fromSmiles(smiles);
    molecule.ensureHelperArrays(OCL.Molecule.cHelperParities);
    for (let bond = 0; bond < molecule.getBonds(); bond++) {
      // A double bond in a ring of up to seven atoms is cis whatever the layout, so it is no choice.
      if (molecule.getBondParity(bond) !== OCL.Molecule.cBondParityNone && !molecule.isSmallRingBond(bond)) return false;
    }
    // Coordinates first: inventing them after the strip would draw the SMILES's configurations back in.
    const flat = molecule.getCompactCopy();
    flat.inventCoordinates();
    flat.stripStereoInformation();
    return isSolved(smiles, flat);
  } catch {
    return false;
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
        templateFromSmiles(definition.name || (index === 0 ? "Fragment 1 (Fixed)" : `Fragment ${index + 1}`), definition.smiles))
      : generateFragments(problem.smiles);
    fragmentCache.set(key, templates);
  }
  return templates;
}

/**
 * Mark's computeLocalLayout, unchanged: a five- or six-membered ring on a regular polygon (or the first
 * real atom at the origin), breadth-first placement at 120°, 40 rounds of spring relaxation, centred.
 */
export function computeLocalLayout(atoms: FragmentAtom[], bonds: readonly Pick<FragmentBond, "a1" | "a2">[]): void {
  const n = atoms.length;
  if (n === 0) return;
  const adj: number[][] = atoms.map(() => []);
  for (const bond of bonds) {
    adj[bond.a1].push(bond.a2);
    adj[bond.a2].push(bond.a1);
  }
  const placed = new Array<boolean>(n).fill(false);
  const bondLen = BOND_LEN;

  let foundRing: number[] | null = null;
  for (let start = 0; start < n && !foundRing; start++) {
    const stack: [number, number[]][] = [[start, [start]]];
    while (stack.length > 0) {
      const [curr, path] = stack.pop()!;
      for (const nxt of adj[curr]) {
        if (nxt === start && (path.length === 6 || path.length === 5)) {
          foundRing = path;
          break;
        }
        if (path.length < 6 && !path.includes(nxt) && nxt > start) stack.push([nxt, [...path, nxt]]);
      }
      if (foundRing) break;
    }
  }

  const queue: number[] = [];
  if (foundRing) {
    const k = foundRing.length;
    const r = bondLen / (2 * Math.sin(Math.PI / k));
    foundRing.forEach((atomIdx, idx) => {
      const ang = (idx * 2 * Math.PI) / k - Math.PI / 2;
      atoms[atomIdx].lx = r * Math.cos(ang);
      atoms[atomIdx].ly = r * Math.sin(ang);
      placed[atomIdx] = true;
      queue.push(atomIdx);
    });
  } else {
    const firstHeavy = Math.max(0, atoms.findIndex(atom => atom.element !== OPEN_VALENCE));
    atoms[firstHeavy].lx = 0;
    atoms[firstHeavy].ly = 0;
    placed[firstHeavy] = true;
    queue.push(firstHeavy);
  }

  while (queue.length > 0) {
    const u = queue.shift()!;
    const unplacedNeighbors = adj[u].filter(v => !placed[v]);
    const placedNeighbors = adj[u].filter(v => placed[v]);
    let baseAngle = 0;
    if (placedNeighbors.length === 1) {
      const p = atoms[placedNeighbors[0]];
      baseAngle = Math.atan2(atoms[u].ly - p.ly, atoms[u].lx - p.lx);
    } else if (placedNeighbors.length >= 2) {
      let sx = 0;
      let sy = 0;
      for (const pidx of placedNeighbors) {
        sx += atoms[pidx].lx - atoms[u].lx;
        sy += atoms[pidx].ly - atoms[u].ly;
      }
      baseAngle = Math.atan2(-sy, -sx);
    }
    unplacedNeighbors.forEach((v, idx) => {
      let angle = baseAngle;
      if (unplacedNeighbors.length === 1) {
        if (placedNeighbors.length === 1) angle = baseAngle + (atoms[u].ly >= 0 ? -Math.PI / 3 : Math.PI / 3);
      } else if (unplacedNeighbors.length === 2) {
        angle = baseAngle + (idx === 0 ? -Math.PI / 3 : Math.PI / 3);
      } else {
        angle = baseAngle + ((idx - (unplacedNeighbors.length - 1) / 2) * (2 * Math.PI)) / 3;
      }
      atoms[v].lx = atoms[u].lx + bondLen * Math.cos(angle);
      atoms[v].ly = atoms[u].ly + bondLen * Math.sin(angle);
      placed[v] = true;
      queue.push(v);
    });
  }

  for (let iter = 0; iter < 40; iter++) {
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        const dx = atoms[j].lx - atoms[i].lx;
        const dy = atoms[j].ly - atoms[i].ly;
        const d = Math.hypot(dx, dy) || 0.01;
        if (adj[i].includes(j)) {
          const force = (d - bondLen) * 0.08;
          atoms[i].lx += (dx / d) * force;
          atoms[i].ly += (dy / d) * force;
          atoms[j].lx -= (dx / d) * force;
          atoms[j].ly -= (dy / d) * force;
        } else if (d < bondLen * 0.85) {
          const push = (bondLen * 0.85 - d) * 0.12;
          atoms[i].lx -= (dx / d) * push;
          atoms[i].ly -= (dy / d) * push;
          atoms[j].lx += (dx / d) * push;
          atoms[j].ly += (dy / d) * push;
        }
      }
    }
  }

  let cx = 0;
  let cy = 0;
  for (const atom of atoms) {
    cx += atom.lx;
    cy += atom.ly;
  }
  cx /= n;
  cy /= n;
  for (const atom of atoms) {
    atom.lx -= cx;
    atom.ly -= cy;
  }
}
