/**
 * Fragments mode (Mark Elliott's v7 page, section 5): fragments placed on the canvas, their open valences
 * ("ports"), click-to-join, bond cleavage and undo. No fragment is special: any open valence can be joined to
 * any other of the same bond order, card to card, piece to piece, or two of one piece to close a ring. The
 * assembled structure is the current piece (the cluster the player last joined into, broke, dragged or
 * tapped: `current`), and its open valences become H.
 *
 * Every fragment and every joined cluster is a ChemDraft molecule: one chem-core MoleculeObject per
 * cluster on the page of a ChemDraft document, changed only by chem-core patches. An open valence is an
 * atom of the molecule on an ordinary bond of the port's order, so ChemDraft lays it out and counts it in
 * its host's valence exactly as Mark's labels did (an O with two open valences reads "O", not "OH2"); the
 * page restyles that bond as his dashed red stub (moleculeLayer.ts) and draws his red '*' badge over the
 * open-valence atom, whose own label is hidden. A hydrogen count a fragment's SMILES states ([CH2]*,
 * [NH2+]*) that ChemDraft would not derive is kept on the drawn atom as its stated count. A fragment of
 * one heavy atom shows its label (CH3, OH) while nothing is joined to it.
 *
 * The structure that is predicted and checked (structureGraph, assembledStructure.ts) is not read from the
 * drawing: the open-valence atoms are left out and every atom of the current piece gets a fixed total
 * hydrogen count, the hydrogens it had in its fragment (counted once, from the fragment's SMILES, with each
 * '*' as a bond) plus one per unit of order of each of its open valences. It has no stereochemistry: no
 * E/Z and no configured stereocentre, whatever the drawing or a fragment's SMILES.
 *
 * A join removes the two open-valence atoms, bonds the hosts and, when they were two clusters, merges the
 * two molecules into one; the joined molecule then gets ChemDraft's 2D layout. A break removes the bond,
 * gives each host its open valence back and splits the molecule when it comes apart. Positions are only
 * ever chosen by the layout or by moving a whole cluster; the chemistry is exactly the fragments' and the
 * joins'.
 *
 * The clusters live in a world of their own (canvas pixels, origin at its top-left corner) that the page
 * shows through a scrolling viewport nothing overlays (fragmentLayout.ts). The world is as large as the
 * viewport and grows only when the clusters cannot all be shown: after a join, a break, an undo or a new
 * viewport size, the piece the player just made is moved by the least that shows it whole, and each cluster
 * that has to move (one it now covers, one out of view) goes to the nearest free place wholly in view; a
 * cluster that need not move does not. Only when one finds no such place are all of them put in rows in view,
 * and only when not even rows fit does one go below the rest, the world growing so the player can scroll to
 * it (settle). A fresh deal is different: it lays every card out together,
 * centred in the viewport, all in view, at a smaller scale when they do not fit at full size
 * (fragmentDeal.ts), and deals them again when the viewport changes size before the player has moved
 * anything (refit). On a join the larger piece stays where it is and the smaller one moves to it (the joined
 * molecule's new layout is turned and moved as a whole, never mirrored, to keep the larger piece's atoms where
 * they were); on a break the larger part stays and the smaller moves off. Besides the chemistry (same atom, already bonded,
 * different bond orders), a join or break is refused only when ChemDraft cannot lay the changed molecule out
 * without two of its own atoms on one spot (NO_LAYOUT_NOTICE; the previous state is kept).
 *
 * Additions to his logic: a ring-closing join between two open valences already in one cluster, of two
 * fragments or of one fragment (a chain closing on itself): the bond is made and ChemDraft lays the
 * cluster out again as a ring. It is refused for two open valences of one atom, and for atoms already
 * bonded. Dragging a cluster, and the placement above.
 */
import { applyPatch, applyPatches, type ChemDraftDocument, type DocumentPatch, type MoleculeAtom, type MoleculeBond, type MoleculeObject } from "@chemdraft/chem-core";
import { atomicNumberForElementSymbol } from "@chemdraft/chem-core";
import { atomImplicitHydrogenCount, moleculeLayoutLabelBoxes } from "@chemdraft/layout-engine";
import { relayoutMolfile2D } from "@chemdraft/ocl-adapter";
import { applyNativeMoleculeEngineRelayout, cleanUpNativeMolecules2d } from "../../documentWorkflow";
import type { AssembledGraph } from "./assembledStructure";
import { dealCards } from "./fragmentDeal";
import { isHydrogenTemplate, OPEN_VALENCE, type FragmentTemplate } from "./fragments";
import {
  combinedAtomId, DRAWING_ZOOM, documentBondLength, emptyGameDocument, nativeMolecule, normalizedNitroGroups, pageMolecules, withGraph, type Point
} from "./molecule";

export interface PortRef {
  fragmentId: number;
  portId: string;
}

export interface Port {
  id: string;
  fragmentId: number;
  /** The fragment atom the open valence is on. */
  hostAtomId: string;
  /** The open-valence atom while the port is open (it is removed by a join and added back by a break). */
  starAtomId: string;
  bondOrder: number;
  connectedTo: PortRef | null;
}

export interface PlacedFragment {
  id: number;
  name: string;
  smiles: string;
  template: FragmentTemplate;
  /** The fragment's atoms (open valences included), by template atom index. */
  atomIds: string[];
  ports: Port[];
}

export interface JoinedBondRef {
  fragAId: number;
  portAId: string;
  fragBId: number;
  portBId: string;
}

export interface Box {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

/**
 * The viewport onto the fragment world, CSS pixels: its size, and where it sits on the workspace with the
 * workspace's size (where a break puts the piece split off is in proportions of the workspace).
 */
export interface FragmentView {
  width: number;
  height: number;
  pageLeft?: number;
  pageTop?: number;
  pageWidth?: number;
}

/** The viewport fragmentLayout.ts gives his 960 x 660 workspace (160 px toolbar, 325 px spectrum panel) before the page has a size. */
export const DEFAULT_VIEW: FragmentView = { width: 788, height: 263, pageLeft: 164, pageTop: 52, pageWidth: 960 };

/** Padding of his cluster container box around the atoms, canvas pixels at full scale. */
export const CLUSTER_PAD = 28;
/**
 * Room kept between an atom label (CH3, with its subscript) and the card's edge, canvas pixels at full
 * scale: the card holds every label as well as every atom, so no label touches its border.
 */
export const LABEL_PAD = 16;
/** Radius of his '*' badge on an open valence, canvas pixels (fragmentCanvas.ts draws it). */
export const PORT_BADGE_RADIUS = 11;
/** Radius of the Break a Bond scissors on a joined bond, canvas pixels at full scale (fragmentCanvas.ts). */
export const SCISSORS_RADIUS = 10;
/** The scissors never shrink below this radius, nor does the reach of a click on a joined bond. */
export const MIN_SCISSORS_RADIUS = 6;
/** Atoms closer than this many bond lengths count as drawn on one spot. */
export const MIN_ATOM_SEPARATION = 0.6;
/** Every cluster box keeps this far inside the world's edges (its outline is never cut off). */
export const WORLD_MARGIN = 4;
/** The least room between two cluster boxes that are placed (not dealt), canvas pixels. */
export const PLACEMENT_GAP = 10;
const PLACEMENT_STEP = 10;
export const UNDO_LIMIT = 30;
const ORDER_NAMES = ["single", "double", "triple"] as const;

const orderName = (order: number) => ORDER_NAMES[Math.min(3, Math.max(1, order)) - 1];
const orderNumber = (order: MoleculeBond["order"]) => (order === "double" ? 2 : order === "triple" ? 3 : 1);

/** Why a join or break was refused (`notice`). */
export const ALREADY_BONDED_NOTICE = "Those two atoms are already bonded, so these open valences cannot be joined.";
export const NO_LAYOUT_NOTICE = "ChemDraft could not lay that structure out without atoms overlapping, so it was not done.";
export const BOND_ORDER_NOTICE = "Those open valences have different bond orders (single, double, triple), so they cannot be joined.";
export const SAME_ATOM_NOTICE = "Those two open valences are on the same atom, so joining them would bond the atom to itself.";

export function boxesOverlap(a: Box, b: Box, gap = 0): boolean {
  return a.minX < b.maxX + gap && b.minX < a.maxX + gap && a.minY < b.maxY + gap && b.minY < a.maxY + gap;
}

const EPSILON = 0.001;

/** Candidate positions along one axis: from `prefer` onwards, then from the start up to it. */
function axisPositions(start: number, end: number, size: number, prefer: number): number[] {
  const positions: number[] = [];
  const last = Math.max(start, end - size);
  const from = Math.max(start, Math.min(prefer, last));
  for (let p = from; p <= last + EPSILON; p += PLACEMENT_STEP) positions.push(p);
  for (let p = start; p < from; p += PLACEMENT_STEP) positions.push(p);
  if (!positions.some(p => Math.abs(p - last) < EPSILON)) positions.push(last);
  return positions;
}

/**
 * Where to put a box (given at its current position) in the world so that it is clear of every box in
 * `occupied`: rows top to bottom from `preferY`, each from `preferX` rightwards and then from the left
 * edge, across the viewport's width (or the box's, when it is wider), and down as far as it takes: a row
 * below every occupied box is always free. Returns the offset to apply.
 */
export function findFreeOffset(box: Box, occupied: readonly Box[], view: FragmentView, preferX = WORLD_MARGIN, preferY = WORLD_MARGIN): Point {
  const width = box.maxX - box.minX;
  const height = box.maxY - box.minY;
  const right = Math.max(view.width, width + 2 * WORLD_MARGIN) - WORLD_MARGIN;
  const below = Math.max(view.height - WORLD_MARGIN, ...occupied.map(other => other.maxY + PLACEMENT_GAP + PLACEMENT_STEP)) + height;
  const xs = axisPositions(WORLD_MARGIN, right, width, preferX);
  const ys = axisPositions(WORLD_MARGIN, below, height, preferY);
  for (const y of ys) {
    for (const x of xs) {
      const candidate = { minX: x, minY: y, maxX: x + width, maxY: y + height };
      if (!occupied.some(other => boxesOverlap(candidate, other, PLACEMENT_GAP))) return { x: x - box.minX, y: y - box.minY };
    }
  }
  // Unreachable: the last row lies below every occupied box.
  return { x: WORLD_MARGIN - box.minX, y: below - height - box.minY };
}

/** The part of the world the viewport shows unscrolled, WORLD_MARGIN inside its edges: where placed cards go. */
export function visibleArea(view: FragmentView): Box {
  return { minX: WORLD_MARGIN, minY: WORLD_MARGIN, maxX: view.width - WORLD_MARGIN, maxY: view.height - WORLD_MARGIN };
}

/** Whether a box lies wholly inside an area. */
export function boxInside(box: Box, area: Box): boolean {
  return box.minX >= area.minX - EPSILON && box.minY >= area.minY - EPSILON && box.maxX <= area.maxX + EPSILON && box.maxY <= area.maxY + EPSILON;
}

/**
 * The nearest place to `target` (the box's top-left corner wanted; its current one when not given) where the
 * box lies wholly inside `area` and at least PLACEMENT_GAP from every box in `occupied`; the offset to apply, or
 * null when there is no such place. Candidates are a PLACEMENT_STEP grid over the area, the area's far edges,
 * and every spot flush (at the gap) with an occupied box's side, so a gap just wide enough is never missed.
 */
export function nearestFreeOffsetInside(box: Box, occupied: readonly Box[], area: Box, target?: Point): Point | null {
  const width = box.maxX - box.minX;
  const height = box.maxY - box.minY;
  const lastX = area.maxX - width;
  const lastY = area.maxY - height;
  if (lastX < area.minX - EPSILON || lastY < area.minY - EPSILON) return null;
  const want = target ?? { x: box.minX, y: box.minY };
  const axis = (start: number, last: number, wanted: number, edges: number[]) => {
    const values = [start, last, Math.min(Math.max(wanted, start), last), ...edges];
    for (let p = start; p <= last + EPSILON; p += PLACEMENT_STEP) values.push(p);
    return [...new Set(values.filter(p => p >= start - EPSILON && p <= last + EPSILON).map(p => Math.min(Math.max(p, start), last)))];
  };
  const xs = axis(area.minX, lastX, want.x, occupied.flatMap(other => [other.maxX + PLACEMENT_GAP, other.minX - PLACEMENT_GAP - width]));
  const ys = axis(area.minY, lastY, want.y, occupied.flatMap(other => [other.maxY + PLACEMENT_GAP, other.minY - PLACEMENT_GAP - height]));
  let best: Point | null = null;
  let bestDistance = Infinity;
  for (const y of ys) {
    for (const x of xs) {
      const distance = Math.hypot(x - want.x, y - want.y);
      if (distance >= bestDistance - EPSILON) continue;
      const candidate = { minX: x, minY: y, maxX: x + width, maxY: y + height };
      if (occupied.some(other => boxesOverlap(candidate, other, PLACEMENT_GAP - EPSILON))) continue;
      best = { x: x - box.minX, y: y - box.minY };
      bestDistance = distance;
    }
  }
  return best;
}

/**
 * Cards of the given sizes in rows inside `area`, in the order given: left to right, PLACEMENT_GAP apart, a new
 * row when the next card would cross the right edge. Each card's top-left corner, or null when they do not all
 * fit (a card wider than the area, or rows taller than it).
 */
export function rowsInside(sizes: readonly { width: number; height: number }[], area: Box): Point[] | null {
  const corners: Point[] = [];
  let x = area.minX;
  let y = area.minY;
  let rowHeight = 0;
  for (const { width, height } of sizes) {
    if (area.minX + width > area.maxX + EPSILON) return null;
    if (x > area.minX && x + width > area.maxX + EPSILON) {
      y += rowHeight + PLACEMENT_GAP;
      x = area.minX;
      rowHeight = 0;
    }
    if (y + height > area.maxY + EPSILON) return null;
    corners.push({ x, y });
    rowHeight = Math.max(rowHeight, height);
    x += width + PLACEMENT_GAP;
  }
  return corners;
}

/** Each molecule's atom labels' extent in page units (null without a label), by molecule: documents are immutable. */
const labelExtents = new WeakMap<MoleculeObject, Box | null>();

function labelExtent(molecule: MoleculeObject): Box | null {
  let extent = labelExtents.get(molecule);
  if (extent === undefined) {
    const labels = moleculeLayoutLabelBoxes(molecule);
    extent = labels.length === 0 ? null : {
      minX: Math.min(...labels.map(label => label.x)), minY: Math.min(...labels.map(label => label.y)),
      maxX: Math.max(...labels.map(label => label.x + label.width)), maxY: Math.max(...labels.map(label => label.y + label.height))
    };
    labelExtents.set(molecule, extent);
  }
  return extent;
}

const atomId = (fragmentId: number, index: number) => `f${fragmentId}a${index}`;
const fragmentOfAtom = (id: string) => Number(/^f(\d+)a/.exec(id)?.[1] ?? NaN);
const joinBondId = (a: PortRef, b: PortRef) => `join_${[`${a.fragmentId}-${a.portId}`, `${b.fragmentId}-${b.portId}`].sort().join("_")}`;

/** The shortest distance between two atoms of one molecule, in bond lengths (Infinity below two atoms). */
export function closestAtomPair(molecule: MoleculeObject, bondLength: number): number {
  let closest = Infinity;
  for (let i = 0; i < molecule.atoms.length; i++) {
    for (let j = i + 1; j < molecule.atoms.length; j++) {
      const a = molecule.atoms[i];
      const b = molecule.atoms[j];
      closest = Math.min(closest, Math.hypot(a.x - b.x, a.y - b.y) / bondLength);
    }
  }
  return closest;
}

interface Snapshot {
  document: ChemDraftDocument;
  fragments: PlacedFragment[];
  current: number | null;
  /** The hydrogen auto-fill hold that went with this state (fillHeld): Undo puts it back with the state. */
  fillHeld: boolean;
}

function cloneFragments(fragments: readonly PlacedFragment[]): PlacedFragment[] {
  return fragments.map(fragment => ({
    ...fragment,
    atomIds: [...fragment.atomIds],
    ports: fragment.ports.map(port => ({ ...port, connectedTo: port.connectedTo ? { ...port.connectedTo } : null }))
  }));
}

/** The workspace geometry a view sits in (its own size and origin when the page gave none). */
function pageGeometry(view: FragmentView): { left: number; top: number; width: number } {
  const left = view.pageLeft ?? 0;
  return { left, top: view.pageTop ?? 0, width: view.pageWidth ?? left + view.width };
}

export class FragmentAssembly {
  document: ChemDraftDocument = emptyGameDocument("nmr-match-fragments");
  fragments: PlacedFragment[] = [];
  undoStack: Snapshot[] = [];
  /**
   * The world-to-canvas scale: 1, or less when a fresh deal does not fit the viewport at full size
   * (fragmentDeal.ts). Set only by a deal; the drawing, the card padding and the badges all scale with it.
   */
  scale = 1;
  /**
   * Whether the clusters are still where the deal put them: nothing moved, joined or broken since. Only then
   * does a new viewport size deal them again (refit).
   */
  untouched = false;
  /** Why the last join or break was refused, or why a fragment could not be laid out (shown on the page), or null. */
  notice: string | null = null;
  /**
   * A fragment of the current piece: the piece the player last changed (joined into, broke, dragged or
   * tapped), which is predicted, checked and carried to Draw; null after a deal, until the first such action.
   * A fragment id rather than a molecule, so it survives the merges and splits that renumber clusters. Set by
   * join (the joined piece, even one of nothing but hydrogens), breakBond (the part that stayed in place) and
   * makeCurrent (a drag or a tap); undo puts back the one before the undone change. Nothing is current until
   * the first join (predicting): a tap or a drag on a card with an open valence before it changes nothing,
   * however many cards were dealt, and a break that leaves no joined bond anywhere leaves none current again.
   * The one exception is a card with no open valence at all: it is a finished structure, so a tap or a drag
   * on it makes it current at any time.
   */
  current: number | null = null;
  /**
   * Set by a break, cleared by the next join or a deal, and put back by Undo as it was in the state Undo
   * restores (it is part of each undo step): while it is set the hydrogen auto-fill
   * (fillOpenValencesWithHydrogens) does nothing, so a bond to a hydrogen that the player broke stays broken
   * even though the piece still matches, and stays broken when Undo goes back to just after that break.
   */
  fillHeld = false;
  /** Hydrogen counts fragments' SMILES state where ChemDraft would derive another, by atom id. */
  private statedHydrogens = new Map<string, number>();
  private nextClusterId = 0;

  get molecules(): MoleculeObject[] {
    return pageMolecules(this.document);
  }

  private get bondLength(): number {
    return documentBondLength(this.document);
  }

  /** Canvas pixels per page unit: DRAWING_ZOOM at the world's scale. */
  get zoom(): number {
    return DRAWING_ZOOM * this.scale;
  }

  /** Padding of the cluster container boxes around the atoms: his 28 px, at the world's scale. */
  get clusterPad(): number {
    return CLUSTER_PAD * this.scale;
  }

  /** Radius of the '*' badges: his 11 px, at the world's scale. */
  get badgeRadius(): number {
    return PORT_BADGE_RADIUS * this.scale;
  }

  /** Radius of the Break a Bond scissors: 10 px at the world's scale, never under MIN_SCISSORS_RADIUS. */
  get scissorsRadius(): number {
    return Math.max(MIN_SCISSORS_RADIUS, SCISSORS_RADIUS * this.scale);
  }

  toCanvas(point: Point): Point {
    return { x: point.x * this.zoom, y: point.y * this.zoom };
  }

  /** His loadProblem fragment set-up: each fragment a ChemDraft molecule in ChemDraft's layout, placed so that no two overlap. */
  load(templates: readonly FragmentTemplate[], view: FragmentView = DEFAULT_VIEW): void {
    this.scale = 1;
    this.untouched = false;
    this.undoStack = [];
    this.nextClusterId = 0;
    this.notice = null;
    this.current = null;
    this.fillHeld = false;
    this.statedHydrogens = new Map();
    this.document = emptyGameDocument("nmr-match-fragments");
    this.fragments = templates.map((template, idx) => {
      const ids = template.atoms.map((_, index) => atomId(idx, index));
      const ports: Port[] = [];
      template.atoms.forEach((atom, index) => {
        if (atom.element !== OPEN_VALENCE) return;
        const bond = template.bonds.find(candidate => candidate.a1 === index || candidate.a2 === index);
        if (!bond) return;
        ports.push({
          id: `port-${idx}-${ports.length}`,
          fragmentId: idx,
          hostAtomId: ids[bond.a1 === index ? bond.a2 : bond.a1],
          starAtomId: ids[index],
          bondOrder: bond.order,
          connectedTo: null
        });
      });
      return { id: idx, name: template.name, smiles: template.smiles, template, atomIds: ids, ports };
    });
    const pageId = this.document.pages[0].id;
    let laidOutEverywhere = true;
    for (const fragment of this.fragments) {
      const molecule = this.fragmentMolecule(fragment);
      this.document = this.decorated(applyPatch(this.document, { op: "addObject", pageId, object: molecule }), molecule.id);
      const laid = this.laidOut(this.document, molecule.id);
      if (laid) this.document = laid;
      else laidOutEverywhere = false;
    }
    if (this.fragments.length === 0) return;
    this.deal(view);
    if (!laidOutEverywhere) this.notice = NO_LAYOUT_NOTICE;
  }

  /** A fragment as a ChemDraft molecule (open valences as unlabelled atoms on bonds of their order), not yet laid out. */
  private fragmentMolecule(fragment: PlacedFragment): MoleculeObject {
    const { template } = fragment;
    const atoms: MoleculeAtom[] = template.atoms.map((atom, index) => {
      const isStar = atom.element === OPEN_VALENCE;
      return {
        id: fragment.atomIds[index],
        element: isStar ? "C" : atom.element,
        // A first guess on a line; the layout replaces it.
        x: 100 + index * this.bondLength, y: 100,
        formalCharge: isStar ? 0 : atom.charge,
        ...(isStar ? { labelVisible: false } : {}),
        ...(!isStar && atom.mass && atomicNumberForElementSymbol(atom.element) !== undefined ? { isotope: atom.mass } : {})
      };
    });
    const bonds: MoleculeBond[] = template.bonds.map((bond, index) => ({
      id: `f${fragment.id}b${index}`,
      fromAtomId: fragment.atomIds[bond.a1],
      toAtomId: fragment.atomIds[bond.a2],
      order: orderName(bond.order)
    }));
    // The hydrogens the SMILES states, where ChemDraft would derive another count (a radical, [NH2+]).
    template.atoms.forEach((atom, index) => {
      if (atom.element === OPEN_VALENCE) return;
      const derived = atomImplicitHydrogenCount(atoms[index], bonds, atoms);
      if (derived !== atom.hCount) this.statedHydrogens.set(atoms[index].id, atom.hCount);
    });
    return nativeMolecule(this.document, this.newClusterId(), this.labelled(atoms, bonds), bonds);
  }

  /**
   * The document with one molecule's atoms as the fragments define them, whatever ChemDraft's graph
   * refresh or layout did to them: each stated hydrogen count (statedHydrogens) and each label's
   * visibility (labelled). Positions and everything else are left as they are.
   */
  private decorated(document: ChemDraftDocument, objectId: string): ChemDraftDocument {
    const molecule = pageMolecules(document).find(entry => entry.id === objectId);
    if (!molecule) return document;
    const atoms = this.labelled(molecule.atoms, molecule.bonds).map(atom => {
      const stated = this.statedHydrogens.get(atom.id);
      return stated === undefined || atom.hydrogenCount === stated ? atom : { ...atom, hydrogenCount: stated };
    });
    const changed = atoms.some((atom, index) => atom.hydrogenCount !== molecule.atoms[index].hydrogenCount ||
      atom.labelVisible !== molecule.atoms[index].labelVisible);
    return changed ? applyPatch(document, { op: "updateObject", objectId, changes: withGraph(molecule, atoms, molecule.bonds) }) : document;
  }

  /** Atom ids of open-valence atoms (open or not: a joined port's atom is simply absent). */
  private isStarAtom(id: string): boolean {
    const fragment = this.fragment(fragmentOfAtom(id));
    return !!fragment && fragment.ports.some(port => port.starAtomId === id);
  }

  /**
   * The atoms with their label visibility: an open-valence atom never shows a label; the atom of a
   * one-heavy-atom fragment shows its label (CH3, OH) while it has no real neighbour, so a lone piece is
   * never drawn as a bare line, and is drawn as ChemDraft draws any atom once something is joined to it.
   */
  private labelled(atoms: readonly MoleculeAtom[], bonds: readonly MoleculeBond[]): MoleculeAtom[] {
    return atoms.map(atom => {
      if (this.isStarAtom(atom.id)) return atom.labelVisible === false ? atom : { ...atom, labelVisible: false };
      const fragment = this.fragment(fragmentOfAtom(atom.id));
      const heavy = fragment ? fragment.template.atoms.filter(entry => entry.element !== OPEN_VALENCE).length : 0;
      if (heavy !== 1) return atom;
      const hasRealNeighbour = bonds.some(bond => {
        const other = bond.fromAtomId === atom.id ? bond.toAtomId : bond.toAtomId === atom.id ? bond.fromAtomId : undefined;
        return other !== undefined && !this.isStarAtom(other);
      });
      const next = { ...atom };
      if (hasRealNeighbour) delete next.labelVisible;
      else next.labelVisible = true;
      return next;
    });
  }

  private newClusterId(): string {
    const taken = new Set(this.document.pages[0].objects.map(object => object.id));
    let id = `cluster_${this.nextClusterId++}`;
    while (taken.has(id)) id = `cluster_${this.nextClusterId++}`;
    return id;
  }

  /** Whether one molecule is drawn soundly: no two atoms on one spot, and every port badge clear of the rest. */
  moleculeSound(molecule: MoleculeObject): boolean {
    if (closestAtomPair(molecule, this.bondLength) < MIN_ATOM_SEPARATION) return false;
    for (const star of molecule.atoms) {
      if (!this.isStarAtom(star.id)) continue;
      for (const other of molecule.atoms) {
        // A badge keeps clear of every other atom and badge of its cluster: two badges never touch.
        if (other.id !== star.id && Math.hypot(star.x - other.x, star.y - other.y) * this.zoom < 2 * this.badgeRadius) return false;
      }
    }
    return true;
  }

  /**
   * ChemDraft's 2D layout of one molecule, the first sound one of: Clean Up's engine re-layout at the
   * style's bond length, its 2D clean-up pass on the drawing as it is, and that pass on the re-layout.
   * Undefined when none of them is sound.
   */
  private laidOut(document: ChemDraftDocument, objectId: string): ChemDraftDocument | undefined {
    const sound = (candidate: ChemDraftDocument) => {
      const molecule = pageMolecules(candidate).find(entry => entry.id === objectId);
      return !!molecule && this.moleculeSound(molecule);
    };
    let relaid: ChemDraftDocument | undefined;
    try {
      relaid = applyNativeMoleculeEngineRelayout(document, objectId, relayoutMolfile2D, { targetBondLengthPx: this.bondLength });
    } catch {
      relaid = undefined;
    }
    const candidates: (() => ChemDraftDocument | undefined)[] = [
      () => (relaid !== document ? relaid : undefined),
      () => cleanUpNativeMolecules2d(document, [objectId]),
      () => (relaid && relaid !== document ? cleanUpNativeMolecules2d(relaid, [objectId]) : undefined),
      // The engine re-layout guided by the drawing as it is: every atom but the open valences held in place.
      () => {
        const molecule = pageMolecules(document).find(entry => entry.id === objectId);
        const fixed = molecule?.atoms.flatMap((atom, index) => (this.isStarAtom(atom.id) ? [] : [index])) ?? [];
        if (!molecule || fixed.length === 0 || fixed.length === molecule.atoms.length) return undefined;
        try {
          const guided = applyNativeMoleculeEngineRelayout(document, objectId,
            molfile => relayoutMolfile2D(molfile, { fixedAtomIndices: fixed }), { targetBondLengthPx: this.bondLength });
          return guided === document ? undefined : guided;
        } catch {
          return undefined;
        }
      },
      // The engine re-layout that keeps the drawing's own scale (3D Clean Up's), brought to the style's bond length.
      () => {
        try {
          const kept = applyNativeMoleculeEngineRelayout(document, objectId, relayoutMolfile2D);
          return kept === document ? undefined : this.atBondLength(kept, objectId);
        } catch {
          return undefined;
        }
      }
    ];
    for (const candidate of candidates) {
      const next = candidate();
      if (next && sound(next)) return this.decorated(next, objectId);
    }
    return sound(document) ? this.decorated(document, objectId) : undefined;
  }

  /** The molecule scaled about its centre so that its median bond is the style's bond length. */
  private atBondLength(document: ChemDraftDocument, objectId: string): ChemDraftDocument | undefined {
    const molecule = pageMolecules(document).find(entry => entry.id === objectId);
    if (!molecule || molecule.bonds.length === 0) return undefined;
    const byId = new Map(molecule.atoms.map(atom => [atom.id, atom]));
    const lengths = molecule.bonds.map(bond => {
      const a = byId.get(bond.fromAtomId)!;
      const b = byId.get(bond.toAtomId)!;
      return Math.hypot(a.x - b.x, a.y - b.y);
    }).sort((a, b) => a - b);
    const median = lengths[Math.floor(lengths.length / 2)];
    if (!(median > 0)) return undefined;
    const scale = this.bondLength / median;
    const cx = molecule.atoms.reduce((sum, atom) => sum + atom.x, 0) / molecule.atoms.length;
    const cy = molecule.atoms.reduce((sum, atom) => sum + atom.y, 0) / molecule.atoms.length;
    const atoms = molecule.atoms.map(atom => ({ ...atom, x: cx + (atom.x - cx) * scale, y: cy + (atom.y - cy) * scale }));
    return applyPatch(document, { op: "updateObject", objectId, changes: { atoms } });
  }

  fragment(id: number): PlacedFragment | undefined {
    return this.fragments.find(fragment => fragment.id === id);
  }

  port(ref: PortRef): Port | undefined {
    return this.fragment(ref.fragmentId)?.ports.find(port => port.id === ref.portId);
  }

  /** The molecule (cluster) an atom is in. */
  objectOfAtom(id: string): MoleculeObject | undefined {
    return this.molecules.find(molecule => molecule.atoms.some(atom => atom.id === id));
  }

  /** The molecule (cluster) holding a fragment. */
  objectOfFragment(fragmentId: number): string | undefined {
    const fragment = this.fragment(fragmentId);
    if (!fragment) return undefined;
    const real = fragment.atomIds.find(id => !fragment.ports.some(port => port.starAtomId === id)) ?? fragment.atomIds[0];
    return this.objectOfAtom(real)?.id;
  }

  /** Canvas position of an atom. */
  atomPosition(id: string): Point | undefined {
    for (const molecule of this.molecules) {
      const atom = molecule.atoms.find(candidate => candidate.id === id);
      if (atom) return this.toCanvas(atom);
    }
    return undefined;
  }

  /** Canvas position of an open valence (its '*' badge). */
  portPosition(ref: PortRef): Point | undefined {
    const port = this.port(ref);
    return port && !port.connectedTo ? this.atomPosition(port.starAtomId) : undefined;
  }

  /** Fragment ids of one molecule. */
  private fragmentsOf(molecule: MoleculeObject): Set<number> {
    return new Set(molecule.atoms.map(atom => fragmentOfAtom(atom.id)).filter(id => Number.isInteger(id)));
  }

  cluster(startFragId: number): Set<number> {
    const objectId = this.objectOfFragment(startFragId);
    const molecule = this.molecules.find(entry => entry.id === objectId);
    return molecule ? this.fragmentsOf(molecule) : new Set([startFragId]);
  }

  /** The connected clusters, each in fragment order, in the order of their lowest fragment. */
  clusters(): Set<number>[] {
    const seen = new Set<number>();
    const clusters: Set<number>[] = [];
    for (const fragment of this.fragments) {
      if (seen.has(fragment.id)) continue;
      const cluster = new Set([...this.cluster(fragment.id)].sort((a, b) => a - b));
      cluster.forEach(id => seen.add(id));
      clusters.push(cluster);
    }
    return clusters;
  }

  hasJoinedBonds(): boolean {
    return this.fragments.some(fragment => fragment.ports.some(port => port.connectedTo !== null));
  }

  /** The current piece's fragments (see `current`), or null when there is none. */
  currentCluster(): Set<number> | null {
    return this.current === null || !this.fragment(this.current) ? null : this.cluster(this.current);
  }

  /** Whether the current piece holds at least one joined bond (what Fragments -> Draw carries). */
  currentHasJoin(): boolean {
    const cluster = this.currentCluster();
    return !!cluster && [...cluster].some(id => this.fragment(id)?.ports.some(port => port.connectedTo !== null));
  }

  /**
   * Whether any piece may be made current by a tap or a drag: once a joined bond is on the page. Before that,
   * nothing is current (see `current`), and only a finished piece (closedPiece) can be made current.
   */
  predicting(): boolean {
    return this.hasJoinedBonds();
  }

  /** Whether the piece holding a fragment has no open valence left: a finished structure. */
  closedPiece(fragmentId: number): boolean {
    return [...this.cluster(fragmentId)].every(id => this.fragment(id)?.ports.every(port => port.connectedTo !== null) ?? true);
  }

  /**
   * Make the piece holding a fragment the current one (the player dragged or tapped it), a piece of nothing
   * but hydrogens included (it is then current, with no structure: structureGraph). Before the first join it
   * does nothing (predicting), unless the piece has no open valence (closedPiece: a finished structure, which
   * no join can come before, however many cards were dealt). Returns whether the current piece changed.
   */
  makeCurrent(fragmentId: number): boolean {
    if (!this.fragment(fragmentId) || (!this.predicting() && !this.closedPiece(fragmentId))) return false;
    if (this.current !== null && this.fragment(this.current) && this.cluster(this.current).has(fragmentId)) return false;
    this.current = fragmentId;
    return true;
  }

  /**
   * Whether a piece is nothing but hydrogen atoms (a lone H or [2H] card, or two of them joined): no structure
   * can be written for it (an open valence would make a hydrogen carry a hydrogen, and H-H is not read as
   * written), so such a piece, when current, has no structure (structureGraph is null).
   */
  private bareHydrogen(fragmentIds: Iterable<number>): boolean {
    const fragments = [...fragmentIds].map(id => this.fragment(id)).filter((fragment): fragment is PlacedFragment => !!fragment);
    return fragments.length > 0 &&
      fragments.every(fragment => fragment.template.atoms.every(atom => atom.element === OPEN_VALENCE || atom.element === "H" || atom.element === "D"));
  }

  /**
   * Whether any two open valences could be joined as far as the chemistry goes: of one bond order, on two
   * atoms that are not bonded already. (Whether ChemDraft can lay the result out is known only by trying.)
   */
  canJoinAny(): boolean {
    const open = this.fragments.flatMap(fragment => fragment.ports.filter(port => !port.connectedTo));
    for (let i = 0; i < open.length; i++) {
      for (let j = i + 1; j < open.length; j++) {
        const a = open[i];
        const b = open[j];
        if (a.bondOrder !== b.bondOrder || a.hostAtomId === b.hostAtomId) continue;
        const molecule = this.objectOfAtom(a.hostAtomId);
        const bonded = !!molecule && molecule.bonds.some(bond =>
          (bond.fromAtomId === a.hostAtomId && bond.toAtomId === b.hostAtomId) || (bond.fromAtomId === b.hostAtomId && bond.toAtomId === a.hostAtomId));
        if (!bonded) return true;
      }
    }
    return false;
  }

  private snapshot(): Snapshot {
    return { document: this.document, fragments: cloneFragments(this.fragments), current: this.current, fillHeld: this.fillHeld };
  }

  private restore(snapshot: Snapshot): void {
    this.document = snapshot.document;
    this.fragments = snapshot.fragments;
    this.current = snapshot.current;
    this.fillHeld = snapshot.fillHeld;
  }

  /** A piece's size for a join or a break: its atoms, open valences left out. */
  private pieceSize(atoms: readonly MoleculeAtom[]): number {
    return atoms.filter(atom => !this.isStarAtom(atom.id)).length;
  }

  /** Put back the state before a refused change and say why. Returns false (the change did not happen). */
  private refuse(snapshot: Snapshot, notice: string): false {
    this.restore(snapshot);
    this.notice = notice;
    return false;
  }

  /**
   * Restore the state before the last join or break as it was drawn, the hydrogen auto-fill hold that went with
   * it included (fillHeld); a card the viewport no longer shows (it changed size since) is moved into view
   * (relocate), when the viewport is given.
   */
  undo(view?: FragmentView): boolean {
    const previous = this.undoStack.pop();
    if (!previous) return false;
    this.untouched = false;
    this.restore(previous);
    this.notice = null;
    if (view) this.relocate(view);
    return true;
  }

  /** Whether every cluster is drawn soundly: atoms and badges of one cluster apart, every box inside the world and clear of every other box. */
  allPlacedSoundly(): boolean {
    return this.molecules.every(molecule => this.moleculeSound(molecule) && this.placedClear(molecule.id));
  }

  private moleculeById(objectId: string): MoleculeObject {
    const molecule = this.molecules.find(entry => entry.id === objectId);
    if (!molecule) throw new Error(`No cluster ${objectId}`);
    return molecule;
  }

  private update(objectId: string, atoms: readonly MoleculeAtom[], bonds: readonly MoleculeBond[], extra: DocumentPatch[] = []): void {
    const molecule = withGraph(this.moleculeById(objectId), this.labelled(atoms, bonds), bonds);
    this.document = applyPatches(this.document, [{ op: "updateObject", objectId, changes: molecule }, ...extra]);
    this.document = this.decorated(this.document, objectId);
    for (const patch of extra) if (patch.op === "addObject") this.document = this.decorated(this.document, patch.object.id);
  }

  /**
   * His joinTwoPorts: join any two open valences of equal bond order. Two clusters become one molecule:
   * the larger one (more atoms; on a tie the one of `refA`, the valence clicked first) stays where it is and
   * the smaller is docked to it, its host on the staying piece's open valence facing it; two open valences
   * already in one cluster (of two fragments, or of one) close a ring. Refused with a notice: two open
   * valences of one atom, different bond orders, and atoms already bonded (the ports would be used up
   * without a new bond). The joined molecule then gets ChemDraft's layout, turned and moved as a whole (never
   * mirrored) so that the atoms of the piece that stayed are as near as they can be to where they were
   * (alignedTo), and a sound place; it becomes the current piece, even when it is nothing but hydrogens.
   * Returns whether they joined.
   */
  join(refA: PortRef, refB: PortRef, view: FragmentView = DEFAULT_VIEW): boolean {
    this.notice = null;
    const portA = this.port(refA);
    const portB = this.port(refB);
    if (!portA || !portB || portA === portB) return false;
    if (portA.connectedTo || portB.connectedTo) return false;
    if (portA.hostAtomId === portB.hostAtomId) {
      this.notice = SAME_ATOM_NOTICE;
      return false;
    }
    if (portA.bondOrder !== portB.bondOrder) {
      this.notice = BOND_ORDER_NOTICE;
      return false;
    }
    const objectA = this.objectOfAtom(portA.hostAtomId);
    const objectB = this.objectOfAtom(portB.hostAtomId);
    if (!objectA || !objectB) return false;
    if (objectA.id === objectB.id && objectA.bonds.some(bond =>
      (bond.fromAtomId === portA.hostAtomId && bond.toAtomId === portB.hostAtomId) ||
      (bond.fromAtomId === portB.hostAtomId && bond.toAtomId === portA.hostAtomId))) {
      this.notice = ALREADY_BONDED_NOTICE;
      return false;
    }

    const before = this.snapshot();
    const stars = new Set([portA.starAtomId, portB.starAtomId]);
    // Where the atoms of the piece that stays were before the join (a ring closure: the whole piece).
    let anchor = new Map(objectA.atoms.filter(atom => !stars.has(atom.id)).map(atom => [atom.id, { x: atom.x, y: atom.y }]));
    const joined: MoleculeBond = {
      id: joinBondId(refA, refB), fromAtomId: portA.hostAtomId, toAtomId: portB.hostAtomId, order: orderName(portA.bondOrder)
    };
    const keepAtoms = (atoms: readonly MoleculeAtom[]) => atoms.filter(atom => !stars.has(atom.id));
    const keepBonds = (bonds: readonly MoleculeBond[]) => bonds.filter(bond => !stars.has(bond.fromAtomId) && !stars.has(bond.toAtomId));
    let survivor = objectA.id;
    if (objectA.id === objectB.id) {
      this.update(objectA.id, keepAtoms(objectA.atoms), [...keepBonds(objectA.bonds), joined]);
    } else {
      let staying = { port: portA, molecule: objectA };
      let moving = { port: portB, molecule: objectB };
      // The larger piece stays in place; the smaller one moves to it.
      if (this.pieceSize(objectB.atoms) > this.pieceSize(objectA.atoms)) [staying, moving] = [moving, staying];
      anchor = new Map(staying.molecule.atoms.filter(atom => !stars.has(atom.id)).map(atom => [atom.id, { x: atom.x, y: atom.y }]));
      const position = (molecule: MoleculeObject, id: string) => molecule.atoms.find(atom => atom.id === id)!;
      const stayingHost = position(staying.molecule, staying.port.hostAtomId);
      const stayingStar = position(staying.molecule, staying.port.starAtomId);
      const movingHost = position(moving.molecule, moving.port.hostAtomId);
      const movingStar = position(moving.molecule, moving.port.starAtomId);
      // Dock: turn the moving cluster so its open valence points back at the staying host, and put its host
      // where the staying open valence was. Only a starting point: the layout below decides the drawing.
      const turn = Math.atan2(stayingHost.y - stayingStar.y, stayingHost.x - stayingStar.x) -
        Math.atan2(movingStar.y - movingHost.y, movingStar.x - movingHost.x);
      const cos = Math.cos(turn);
      const sin = Math.sin(turn);
      const docked = moving.molecule.atoms.map(atom => {
        const dx = atom.x - movingHost.x;
        const dy = atom.y - movingHost.y;
        return { ...atom, x: stayingStar.x + dx * cos - dy * sin, y: stayingStar.y + dx * sin + dy * cos };
      });
      survivor = staying.molecule.id;
      this.update(
        survivor,
        [...keepAtoms(staying.molecule.atoms), ...keepAtoms(docked)],
        [...keepBonds(staying.molecule.bonds), ...keepBonds(moving.molecule.bonds), joined],
        [{ op: "removeObject", objectId: moving.molecule.id }]
      );
    }
    portA.connectedTo = { fragmentId: portB.fragmentId, portId: portB.id };
    portB.connectedTo = { fragmentId: portA.fragmentId, portId: portA.id };
    const laid = this.laidOut(this.document, survivor);
    if (!laid) return this.refuse(before, NO_LAYOUT_NOTICE);
    this.document = this.alignedTo(laid, survivor, anchor);
    this.settle([survivor], view, new Map(), survivor);
    // The joined piece becomes the current one, whatever it is made of: the player touched it last.
    this.current = portA.fragmentId;
    this.fillHeld = false;
    return this.succeeded(before);
  }

  /**
   * His breakJoinedBond, on any joined bond: cut it and give both hosts their open valence back, each along
   * the cut bond. When the molecule comes apart, the smaller part (a bare hydrogen whenever the other part is
   * not one; else fewer atoms; on a tie, the part without the current piece's fragment, else the part of
   * `fragAId`'s port) becomes a molecule of its own and moves to the free place in view nearest his x of at least
   * 72% of the width (settle), and the larger part stays where it is (moved only as far as it takes to show it whole) and becomes the current piece (the part that
   * moved, should the one that stayed be a bare hydrogen and that one not); a ring bond leaves one molecule,
   * which gets ChemDraft's layout again and becomes the current piece. A break that leaves no joined bond
   * anywhere leaves no current piece (predicting). Until the player's next join or undo, the hydrogen
   * auto-fill is held (fillHeld). Refused with a notice, the previous state kept, only when ChemDraft
   * cannot lay a part out soundly.
   */
  breakBond(fragAId: number, portAId: string, view: FragmentView = DEFAULT_VIEW): boolean {
    this.notice = null;
    const portA = this.port({ fragmentId: fragAId, portId: portAId });
    if (!portA || !portA.connectedTo) return false;
    const portB = this.port(portA.connectedTo);
    if (!portB) return false;
    const molecule = this.objectOfAtom(portA.hostAtomId);
    if (!molecule) return false;
    const before = this.snapshot();
    const refA = { fragmentId: portA.fragmentId, portId: portA.id };
    const refB = { fragmentId: portB.fragmentId, portId: portB.id };
    portA.connectedTo = null;
    portB.connectedTo = null;

    const hostA = molecule.atoms.find(atom => atom.id === portA.hostAtomId)!;
    const hostB = molecule.atoms.find(atom => atom.id === portB.hostAtomId)!;
    const order = orderName(portA.bondOrder);
    const bondLength = this.bondLength;
    // Each open valence one bond length from its host, along the bond that was cut.
    const starAtom = (port: Port, host: MoleculeAtom, other: MoleculeAtom): MoleculeAtom => {
      const length = Math.hypot(other.x - host.x, other.y - host.y) || 1;
      return {
        id: port.starAtomId, element: "C", formalCharge: 0, labelVisible: false,
        x: host.x + (other.x - host.x) / length * bondLength, y: host.y + (other.y - host.y) / length * bondLength
      };
    };
    const starBond = (port: Port): MoleculeBond => ({ id: `${port.starAtomId}_open`, fromAtomId: port.hostAtomId, toAtomId: port.starAtomId, order });
    const cut = joinBondId(refA, refB);
    const bonds = [...molecule.bonds.filter(bond => bond.id !== cut), starBond(portA), starBond(portB)];
    const atoms = [...molecule.atoms, starAtom(portA, hostA, hostB), starAtom(portB, hostB, hostA)];

    // Which atoms stay connected to host B once the bond is cut.
    const neighbours = new Map<string, string[]>();
    for (const bond of bonds) {
      neighbours.set(bond.fromAtomId, [...(neighbours.get(bond.fromAtomId) ?? []), bond.toAtomId]);
      neighbours.set(bond.toAtomId, [...(neighbours.get(bond.toAtomId) ?? []), bond.fromAtomId]);
    }
    const sideB = new Set([hostB.id]);
    const queue = [hostB.id];
    while (queue.length > 0) {
      for (const next of neighbours.get(queue.shift()!) ?? []) {
        if (!sideB.has(next)) {
          sideB.add(next);
          queue.push(next);
        }
      }
    }
    if (sideB.has(hostA.id)) {
      // A ring bond: nothing comes apart.
      this.update(molecule.id, atoms, bonds);
      const laid = this.laidOut(this.document, molecule.id);
      if (!laid) return this.refuse(before, NO_LAYOUT_NOTICE);
      this.document = laid;
      this.settle([molecule.id], view, new Map(), molecule.id);
      this.current = this.predicting() ? portA.fragmentId : null;
      return this.brokeBond(before);
    }
    const inB = (id: string) => sideB.has(id);
    // The smaller part moves (a bare hydrogen always does, when the other part is not one); on a tie the part
    // without the current piece's fragment, else A's side (his choice).
    const sizeA = this.pieceSize(atoms.filter(atom => !inB(atom.id)));
    const sizeB = this.pieceSize(atoms.filter(atom => inB(atom.id)));
    const fragmentsA = new Set(atoms.filter(atom => !inB(atom.id)).map(atom => fragmentOfAtom(atom.id)));
    const fragmentsB = new Set(atoms.filter(atom => inB(atom.id)).map(atom => fragmentOfAtom(atom.id)));
    const bareA = this.bareHydrogen(fragmentsA);
    const bareB = this.bareHydrogen(fragmentsB);
    const currentInA = this.current !== null && fragmentsA.has(this.current);
    const moveA = bareA !== bareB ? bareA : sizeA !== sizeB ? sizeA < sizeB : !currentInA;
    const splitId = this.newClusterId();
    const stays = (id: string) => (moveA ? inB(id) : !inB(id));
    const split = nativeMolecule(this.document, splitId, this.labelled(atoms.filter(atom => !stays(atom.id)), bonds),
      bonds.filter(bond => !stays(bond.fromAtomId)));
    this.update(molecule.id, atoms.filter(atom => stays(atom.id)), bonds.filter(bond => stays(bond.fromAtomId)),
      [{ op: "addObject", pageId: this.document.pages[0].id, object: split }]);
    for (const id of [molecule.id, splitId]) {
      if (this.moleculeSound(this.moleculeById(id))) continue;
      const laid = this.laidOut(this.document, id);
      if (!laid) return this.refuse(before, NO_LAYOUT_NOTICE);
      this.document = laid;
    }
    const page = pageGeometry(view);
    const prefer = { x: Math.max(460, page.width * 0.72) - page.left, y: this.containerBox(splitId).minY - 24 };
    this.settle([splitId, molecule.id], view, new Map([[splitId, prefer]]), molecule.id);
    // The part that stayed in place is the current piece; the part that moved, should the one that stayed be a
    // bare hydrogen and the other not. None, once no joined bond is left anywhere (predicting).
    const stayed = moveA ? portB.fragmentId : portA.fragmentId;
    const went = moveA ? portA.fragmentId : portB.fragmentId;
    this.current = !this.predicting() ? null
      : this.bareHydrogen(this.cluster(stayed)) && !this.bareHydrogen(this.cluster(went)) ? went : stayed;
    return this.brokeBond(before);
  }

  /** After a break: an undo step, and the hydrogen auto-fill held until the player's next join or undo (fillHeld). */
  private brokeBond(before: Snapshot): true {
    this.fillHeld = true;
    return this.succeeded(before);
  }

  /**
   * The document with one molecule turned and moved as a whole, never mirrored, so that its atoms in `anchor`
   * are as near as they can be to the positions given there (least squares): after a join's layout, the
   * piece that stayed looks as if it had not moved. Unchanged when fewer than one anchored atom is left.
   */
  private alignedTo(document: ChemDraftDocument, objectId: string, anchor: ReadonlyMap<string, Point>): ChemDraftDocument {
    const molecule = pageMolecules(document).find(entry => entry.id === objectId);
    if (!molecule) return document;
    const pairs = molecule.atoms.flatMap(atom => {
      const was = anchor.get(atom.id);
      return was ? [{ now: atom, was }] : [];
    });
    if (pairs.length === 0) return document;
    const mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;
    const nowX = mean(pairs.map(pair => pair.now.x));
    const nowY = mean(pairs.map(pair => pair.now.y));
    const wasX = mean(pairs.map(pair => pair.was.x));
    const wasY = mean(pairs.map(pair => pair.was.y));
    // The rotation that best takes the laid-out positions onto the old ones (two-dimensional Kabsch).
    let cross = 0;
    let dot = 0;
    for (const { now, was } of pairs) {
      const px = now.x - nowX;
      const py = now.y - nowY;
      const qx = was.x - wasX;
      const qy = was.y - wasY;
      cross += px * qy - py * qx;
      dot += px * qx + py * qy;
    }
    const angle = pairs.length > 1 && (cross !== 0 || dot !== 0) ? Math.atan2(cross, dot) : 0;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const atoms = molecule.atoms.map(atom => {
      const dx = atom.x - nowX;
      const dy = atom.y - nowY;
      return { ...atom, x: wasX + dx * cos - dy * sin, y: wasY + dx * sin + dy * cos };
    });
    return applyPatch(document, { op: "updateObject", objectId, changes: withGraph(molecule, atoms, molecule.bonds) });
  }

  /** After a join or break: the state before it becomes an undo step. */
  private succeeded(before: Snapshot): true {
    this.untouched = false;
    this.undoStack.push(before);
    if (this.undoStack.length > UNDO_LIMIT) this.undoStack.shift();
    this.notice = null;
    return true;
  }

  /** Every cluster's padded box except one. */
  private boxesExcept(objectId: string): Box[] {
    return this.molecules.filter(molecule => molecule.id !== objectId).map(molecule => this.containerBox(molecule.id));
  }

  /** A cluster's box inside the world (WORLD_MARGIN from its top and left edges) and clear of every other box. */
  private placedClear(objectId: string): boolean {
    const box = this.containerBox(objectId);
    return box.minX >= WORLD_MARGIN - EPSILON && box.minY >= WORLD_MARGIN - EPSILON &&
      !this.boxesExcept(objectId).some(other => boxesOverlap(box, other));
  }

  /** A cluster's box wholly in view (visibleArea) and at least PLACEMENT_GAP from every other box. */
  private placedInView(objectId: string, view: FragmentView): boolean {
    const box = this.containerBox(objectId);
    return boxInside(box, visibleArea(view)) && !this.boxesExcept(objectId).some(other => boxesOverlap(box, other, PLACEMENT_GAP - EPSILON));
  }

  /** Move a cluster to the nearest free place wholly in view (nearestFreeOffsetInside). Returns false, moving nothing, when there is none. */
  private placeInView(objectId: string, view: FragmentView, target?: Point): boolean {
    const offset = nearestFreeOffsetInside(this.containerBox(objectId), this.boxesExcept(objectId), visibleArea(view), target);
    if (!offset) return false;
    this.translateMolecule(objectId, offset.x, offset.y);
    return true;
  }

  /** Put a cluster in a free place of the world, clear of `occupied` (findFreeOffset: there always is one). */
  private placeCluster(objectId: string, occupied: readonly Box[], view: FragmentView, prefer: Point): void {
    const offset = findFreeOffset(this.containerBox(objectId), occupied, view, prefer.x, prefer.y);
    this.translateMolecule(objectId, offset.x, offset.y);
  }

  /**
   * Move a cluster by the least that puts its box wholly in view (visibleArea); one larger than the view is put
   * at its top-left corner. Never past the world's top or left edge.
   */
  private clampIntoView(objectId: string, view: FragmentView): void {
    const box = this.containerBox(objectId);
    const area = visibleArea(view);
    const shift = (min: number, max: number, lo: number, hi: number) =>
      min < lo || max - min > hi - lo ? lo - min : max > hi ? hi - max : 0;
    this.translateMolecule(objectId, shift(box.minX, box.maxX, area.minX, area.maxX), shift(box.minY, box.maxY, area.minY, area.maxY));
  }

  /**
   * Make the clusters sound and in view after a change (a join, a break, an undo, a new viewport size). The one
   * the player just made (`stay`: the joined piece, the part of a break that stayed) is moved by the least that
   * puts it wholly in view; any other changed one (`focus`) that is out of view, too close to another box or
   * given a preferred spot, and then every other cluster that one of them now covers or that lies out of view,
   * goes to the nearest free place wholly in view (nearest to its preferred spot, else to where it is), in turn
   * and then, should one find none, the largest first. A cluster that is in view and clear of the changed ones
   * does not move. Only when some cluster still finds no place may the others move: every cluster but the one
   * just made is placed again, the largest first, each as near to where it is as it can go; failing that they
   * are all put in rows in view, should they fit there; if not even rows fit, a cluster that found no place
   * goes below the others and the world grows (the viewport scrolls to it). Never fails.
   */
  private settle(focus: readonly string[], view: FragmentView, prefer = new Map<string, Point>(), stay?: string): void {
    const area = visibleArea(view);
    if (stay) this.clampIntoView(stay, view);
    // What has to move: the changed clusters out of view, too close to another or given a spot, then every other
    // one that a changed cluster covers or that is out of view. Everything else stays where it is.
    const movers = focus.filter(id => id !== stay && (prefer.has(id) || !this.placedInView(id, view)));
    const fixedChanged = focus.filter(id => !movers.includes(id));
    for (const molecule of this.molecules) {
      if (focus.includes(molecule.id)) continue;
      const box = this.containerBox(molecule.id);
      const covered = fixedChanged.some(id => boxesOverlap(box, this.containerBox(id), PLACEMENT_GAP - EPSILON));
      if (covered || !boxInside(box, area)) movers.push(molecule.id);
    }
    if (movers.length === 0) return;
    // Each to the nearest free place in view, in that order; failing that, the largest first (a large card
    // left for last may find no gap that the smaller ones would have left it).
    const start = this.document;
    const placeAll = (order: readonly string[]) => {
      this.document = start;
      // Every mover is out of the way until its turn comes, so none blocks a place another could take.
      const parked = new Set(order);
      const homeless: string[] = [];
      for (const id of order) {
        parked.delete(id);
        const occupied = this.molecules.filter(molecule => molecule.id !== id && !parked.has(molecule.id)).map(molecule => this.containerBox(molecule.id));
        const offset = nearestFreeOffsetInside(this.containerBox(id), occupied, area, prefer.get(id));
        if (offset) {
          this.translateMolecule(id, offset.x, offset.y);
        } else {
          // Still out of the way: it takes no place from the others, and goes below them if nothing else works.
          parked.add(id);
          homeless.push(id);
        }
      }
      return homeless;
    };
    const cardArea = (id: string) => {
      const box = this.containerBox(id);
      return (box.maxX - box.minX) * (box.maxY - box.minY);
    };
    if (placeAll(movers).length === 0) return;
    const largestFirst = (ids: readonly string[]) => [...ids].sort((a, b) => cardArea(b) - cardArea(a));
    if (placeAll(largestFirst(movers)).length === 0) return;
    // No free place for some card around the cards that stay: every card but the one just made is placed
    // again, the largest first, each as near to where it is as it can go (most go nowhere).
    if (placeAll(largestFirst(this.molecules.map(molecule => molecule.id).filter(id => id !== stay))).length === 0) return;
    // Still none: all of them in rows in view, should they fit there.
    this.document = start;
    if (this.arrangeInRows(view, stay)) return;
    // Not even rows fit: what found no place goes below the rest, and the world grows to hold it.
    for (const id of placeAll(movers)) {
      const box = this.containerBox(id);
      this.placeCluster(id, this.boxesExcept(id), view, { x: box.minX, y: box.minY });
    }
  }

  /**
   * Every cluster in rows wholly in view (rowsInside), the one the player just made (`first`) first and the
   * rest by where they are (top to bottom, then left to right), or failing that the tallest first. Returns
   * false, moving nothing, when they fit in rows neither way.
   */
  private arrangeInRows(view: FragmentView, first?: string): boolean {
    const cards = this.molecules.map(molecule => ({ id: molecule.id, box: this.containerBox(molecule.id) }));
    const height = (card: (typeof cards)[number]) => card.box.maxY - card.box.minY;
    const byPlace = [...cards].sort((a, b) => Number(b.id === first) - Number(a.id === first) ||
      a.box.minY - b.box.minY || a.box.minX - b.box.minX);
    const byHeight = [...cards].sort((a, b) => height(b) - height(a));
    for (const order of [byPlace, byHeight]) {
      const corners = rowsInside(order.map(card => ({ width: card.box.maxX - card.box.minX, height: height(card) })), visibleArea(view));
      if (!corners) continue;
      order.forEach((card, index) => this.translateMolecule(card.id, corners[index].x - card.box.minX, corners[index].y - card.box.minY));
      return true;
    }
    return false;
  }

  /**
   * Bring every cluster the viewport does not wholly show into view, each to the nearest free place there (see
   * settle), after the viewport changed size or Undo put back an earlier drawing. Clusters already in view do
   * not move. Returns whether anything moved.
   */
  relocate(view: FragmentView): boolean {
    const before = this.document;
    this.settle([], view);
    return this.document !== before;
  }

  /**
   * Deal every cluster afresh (fragmentDeal.ts): all of them together, centred in the viewport, none
   * overlapping, all inside the viewport; when they do not all fit at full size the world's scale goes down
   * until they do.
   */
  private deal(view: FragmentView): void {
    this.scale = 1;
    const order = [...new Set(this.fragments.map(fragment => this.objectOfFragment(fragment.id)).filter((id): id is string => !!id))];
    const sizes = order.map(id => {
      const box = this.containerBox(id);
      return { width: box.maxX - box.minX, height: box.maxY - box.minY };
    });
    // Whole pixels, downwards: the page sizes the viewport element to rounded pixels, and a deal a fraction
    // wider than its client area would give the world a scrollbar.
    const dealt = dealCards(sizes, Math.floor(view.width), Math.floor(view.height));
    this.scale = dealt.scale;
    order.forEach((id, index) => {
      const box = this.containerBox(id);
      const centre = dealt.centres[index];
      this.translateMolecule(id, centre.x - (box.minX + box.maxX) / 2, centre.y - (box.minY + box.maxY) / 2);
    });
    this.untouched = true;
  }

  /**
   * Deal the clusters again for a viewport of a new size, when they are still where the deal put them
   * (untouched); clusters the player has moved, joined or broken are never moved. Returns whether it dealt.
   */
  refit(view: FragmentView): boolean {
    if (!this.untouched || this.molecules.length === 0) return false;
    this.deal(view);
    return true;
  }

  /**
   * The world's size: the viewport's, grown to hold every cluster box with WORLD_MARGIN to spare. The page
   * scrolls the viewport over it.
   */
  worldSize(view: FragmentView = DEFAULT_VIEW): { width: number; height: number } {
    let width = view.width;
    let height = view.height;
    for (const molecule of this.molecules) {
      const box = this.containerBox(molecule.id);
      width = Math.max(width, box.maxX + WORLD_MARGIN);
      height = Math.max(height, box.maxY + WORLD_MARGIN);
    }
    // Whole pixels, up, but never for floating-point error: a box edge at 165.00000000000003 in a 169 px
    // viewport fits it exactly and must not grow the world by a pixel (and give it a scrollbar).
    return { width: Math.ceil(width - EPSILON), height: Math.ceil(height - EPSILON) };
  }

  /** Move a molecule by a canvas offset. */
  private translateMolecule(objectId: string, dx: number, dy: number): void {
    if (dx === 0 && dy === 0) return;
    const molecule = this.moleculeById(objectId);
    const px = dx / this.zoom;
    const py = dy / this.zoom;
    this.document = applyPatch(this.document, {
      op: "updateObject", objectId,
      changes: { atoms: molecule.atoms.map(atom => ({ ...atom, x: atom.x + px, y: atom.y + py })), x: molecule.x + px, y: molecule.y + py }
    });
  }

  /** Move every fragment of the cluster holding `fragmentId` (canvas pixels), never past the world's top or left edge. */
  moveCluster(fragmentId: number, dx: number, dy: number): void {
    const objectId = this.objectOfFragment(fragmentId);
    if (!objectId) return;
    const box = this.containerBox(objectId);
    const mx = Math.max(dx, Math.min(0, WORLD_MARGIN - box.minX));
    const my = Math.max(dy, Math.min(0, WORLD_MARGIN - box.minY));
    if (mx !== 0 || my !== 0) this.untouched = false;
    this.translateMolecule(objectId, mx, my);
  }

  /** Bounding box of a molecule's atoms in canvas pixels, padded. */
  moleculeBox(objectId: string, pad = 0): Box {
    const molecule = this.moleculeById(objectId);
    const xs = molecule.atoms.map(atom => atom.x * this.zoom);
    const ys = molecule.atoms.map(atom => atom.y * this.zoom);
    return { minX: Math.min(...xs) - pad, minY: Math.min(...ys) - pad, maxX: Math.max(...xs) + pad, maxY: Math.max(...ys) + pad };
  }

  /**
   * A molecule's card as drawn: its atoms padded by clusterPad and its atom labels (with their subscripts
   * and charges) padded by LABEL_PAD, at the world's scale.
   */
  containerBox(objectId: string): Box {
    const atoms = this.moleculeBox(objectId, this.clusterPad);
    const labels = labelExtent(this.moleculeById(objectId));
    if (!labels) return atoms;
    const pad = LABEL_PAD * this.scale;
    return {
      minX: Math.min(atoms.minX, labels.minX * this.zoom - pad), minY: Math.min(atoms.minY, labels.minY * this.zoom - pad),
      maxX: Math.max(atoms.maxX, labels.maxX * this.zoom + pad), maxY: Math.max(atoms.maxY, labels.maxY * this.zoom + pad)
    };
  }

  /** A cluster's card as drawn (containerBox). */
  cardBox(cluster: ReadonlySet<number>): Box {
    const objectId = this.objectOfFragment([...cluster][0]);
    return objectId ? this.containerBox(objectId) : { minX: 0, minY: 0, maxX: 0, maxY: 0 };
  }

  /** His joined bonds, each once, as [fragment, port, other fragment, other port]. */
  joinedBonds(): { fragment: PlacedFragment; port: Port; other: PlacedFragment; otherPort: Port }[] {
    const seen = new Set<string>();
    const joined: { fragment: PlacedFragment; port: Port; other: PlacedFragment; otherPort: Port }[] = [];
    for (const fragment of this.fragments) {
      for (const port of fragment.ports) {
        if (!port.connectedTo) continue;
        const key = joinBondId({ fragmentId: fragment.id, portId: port.id }, port.connectedTo);
        if (seen.has(key)) continue;
        seen.add(key);
        const other = this.fragment(port.connectedTo.fragmentId);
        const otherPort = other?.ports.find(p => p.id === port.connectedTo!.portId);
        if (other && otherPort) joined.push({ fragment, port, other, otherPort });
      }
    }
    return joined;
  }

  /** His hitTestOpenPort: the nearest open valence within 20 px (at the world's scale, never under 8 px). */
  hitTestOpenPort(mx: number, my: number): PortRef | null {
    let best: PortRef | null = null;
    let bestDist = Math.max(8, 20 * this.scale);
    for (const fragment of this.fragments) {
      for (const port of fragment.ports) {
        if (port.connectedTo) continue;
        const pt = this.atomPosition(port.starAtomId);
        if (!pt) continue;
        const d = Math.hypot(mx - pt.x, my - pt.y);
        if (d <= bestDist) {
          bestDist = d;
          best = { fragmentId: fragment.id, portId: port.id };
        }
      }
    }
    return best;
  }

  /**
   * His hitTestJoinedBond: the joined bond whose scissors (at its midpoint, scissorsRadius) hold the point,
   * the topmost drawn first; else the nearest joined bond within 16 px (at the world's scale, never under
   * MIN_SCISSORS_RADIUS, so never less than the scissors' radius).
   */
  hitTestJoinedBond(mx: number, my: number): JoinedBondRef | null {
    const bonds = this.joinedBonds().flatMap(({ fragment, port, other, otherPort }) => {
      const posA = this.atomPosition(port.hostAtomId);
      const posB = this.atomPosition(otherPort.hostAtomId);
      return posA && posB ? [{ ref: { fragAId: fragment.id, portAId: port.id, fragBId: other.id, portBId: otherPort.id }, posA, posB }] : [];
    });
    const radius = this.scissorsRadius;
    // The scissors are drawn in this order, so a later pair covers an earlier one where they overlap.
    for (let i = bonds.length - 1; i >= 0; i--) {
      const { ref, posA, posB } = bonds[i];
      if (Math.hypot(mx - (posA.x + posB.x) / 2, my - (posA.y + posB.y) / 2) <= radius) return ref;
    }
    let best: JoinedBondRef | null = null;
    let bestDist = Math.max(MIN_SCISSORS_RADIUS, 16 * this.scale);
    for (const { ref, posA, posB } of bonds) {
      const dx = posB.x - posA.x;
      const dy = posB.y - posA.y;
      const lenSq = dx * dx + dy * dy;
      if (!lenSq) continue;
      const t = Math.max(0, Math.min(1, ((mx - posA.x) * dx + (my - posA.y) * dy) / lenSq));
      const d = Math.hypot(mx - (posA.x + t * dx), my - (posA.y + t * dy));
      if (d < bestDist) {
        bestDist = d;
        best = ref;
      }
    }
    return best;
  }

  /** The fragment whose cluster box (as drawn) contains the point; the topmost drawn cluster wins. */
  hitTestCluster(mx: number, my: number): number | null {
    const clusters = this.clusters();
    for (let i = clusters.length - 1; i >= 0; i--) {
      const box = this.cardBox(clusters[i]);
      if (mx >= box.minX && mx <= box.maxX && my >= box.minY && my <= box.maxY) return [...clusters[i]][0];
    }
    return null;
  }

  /** Open valences left on the current piece (they count as H); 0 when there is none. */
  openValencesOnCurrent(): number {
    return [...(this.currentCluster() ?? [])].reduce((sum, id) => sum + (this.fragment(id)?.ports.filter(port => !port.connectedTo).length ?? 0), 0);
  }

  /** Fragments that are not part of the current piece (his "distractor fragments unused"). */
  unusedFragments(): number {
    return this.fragments.length - (this.currentCluster()?.size ?? 0);
  }

  /** The open-valence atoms currently on the page. */
  openValenceAtomIds(): Set<string> {
    return new Set(this.fragments.flatMap(fragment => fragment.ports.filter(port => !port.connectedTo).map(port => port.starAtomId)));
  }

  /** The bonds from hosts to their open valences (drawn as his dashed stubs). */
  openValenceBondIds(): Set<string> {
    const stars = this.openValenceAtomIds();
    return new Set(this.molecules.flatMap(molecule => molecule.bonds
      .filter(bond => stars.has(bond.fromAtomId) || stars.has(bond.toAtomId)).map(bond => bond.id)));
  }

  /**
   * His buildCombinedAssembledGraph: the current piece as the structure that is predicted and checked
   * (assembledStructure.ts), or null while there is none (a fresh deal) or it is nothing but hydrogens. Its open-valence atoms are left out; every atom gets a
   * fixed total hydrogen count, the hydrogens it had in its fragment (FragmentAtom.hCount, each '*' counted
   * as a bond) plus one per unit of order of each of its open valences, so no reader infers any; a drawn
   * neutral nitro group is written charge-separated, as the target's is (normalizedNitroGroups). No
   * configuration is carried: Fragments mode builds no stereochemistry.
   */
  structureGraph(): AssembledGraph | null {
    // A piece of nothing but hydrogens has no structure to write (bareHydrogen).
    if (this.current === null || this.bareHydrogen(this.cluster(this.current))) return null;
    const currentId = this.objectOfFragment(this.current);
    const molecule = this.molecules.find(entry => entry.id === currentId);
    if (!molecule) return null;
    const stars = this.openValenceAtomIds();
    const openOrders = new Map<string, number>();
    for (const fragment of this.fragments) {
      for (const port of fragment.ports) {
        if (!port.connectedTo) openOrders.set(port.hostAtomId, (openOrders.get(port.hostAtomId) ?? 0) + port.bondOrder);
      }
    }
    const { atoms, bonds } = normalizedNitroGroups(
      molecule.atoms.filter(atom => !stars.has(atom.id)),
      molecule.bonds.filter(bond => !stars.has(bond.fromAtomId) && !stars.has(bond.toAtomId))
    );
    const templateAtom = (id: string) => {
      const match = /^f(\d+)a(\d+)$/.exec(id);
      return match ? this.fragment(Number(match[1]))?.template.atoms[Number(match[2])] : undefined;
    };
    // A joined hydrogen fragment is a hydrogen of the atom it is joined to: it adds one to that atom's fixed
    // count, as the open valence it filled did, and is not an atom of the structure.
    const folded = new Map<string, number>();
    const hydrogenAtoms = new Set<string>();
    for (const atom of atoms) {
      const fragment = this.fragment(fragmentOfAtom(atom.id));
      if (!fragment || !isHydrogenTemplate(fragment.template) || atom.id !== fragment.atomIds[0]) continue;
      const own = bonds.filter(bond => bond.fromAtomId === atom.id || bond.toAtomId === atom.id);
      if (own.length !== 1 || own[0].order !== "single") continue;
      const host = own[0].fromAtomId === atom.id ? own[0].toAtomId : own[0].fromAtomId;
      if (hydrogenAtoms.has(host) || atoms.find(entry => entry.id === host)?.element === "H") continue;
      hydrogenAtoms.add(atom.id);
      folded.set(host, (folded.get(host) ?? 0) + 1);
    }
    const kept = atoms.filter(atom => !hydrogenAtoms.has(atom.id));
    const index = new Map(kept.map((atom, i) => [atom.id, i]));
    return {
      atoms: kept.map(atom => ({
        id: combinedAtomId(molecule.id, atom.id),
        element: atom.element,
        charge: atom.formalCharge ?? 0,
        ...(atom.isotope ? { mass: atom.isotope } : {}),
        hydrogens: (templateAtom(atom.id)?.hCount ?? 0) + (openOrders.get(atom.id) ?? 0) + (folded.get(atom.id) ?? 0)
      })),
      bonds: bonds
        .filter(bond => !hydrogenAtoms.has(bond.fromAtomId) && !hydrogenAtoms.has(bond.toAtomId))
        .map(bond => ({ a: index.get(bond.fromAtomId)!, b: index.get(bond.toAtomId)!, order: orderNumber(bond.order) }))
    };
  }

  /**
   * Mark's autoFillRemainingValencesWithHydrogens (v17.7): when the current piece matches, join each of
   * its open single valences to a hydrogen fragment (isHydrogenTemplate) that is not part of it, in
   * fragment and port order, so the answer is drawn with its hydrogens; only when there are enough free
   * hydrogen fragments for all of them. The chemistry does not change (an open valence already counts as
   * a hydrogen). Like his, the fill is no undo step of its own: undo goes back to before the join that
   * completed the match. All or nothing: if ChemDraft cannot lay a join out, nothing is filled. Nothing is
   * filled either after a break, until the player's next join or undo (fillHeld): a broken bond to a hydrogen
   * stays broken. Returns whether it filled.
   */
  fillOpenValencesWithHydrogens(view: FragmentView = DEFAULT_VIEW): boolean {
    const piece = this.currentCluster();
    if (!piece || this.fillHeld) return false;
    const open: PortRef[] = [];
    const free: PortRef[] = [];
    for (const fragment of this.fragments) {
      const inPiece = piece.has(fragment.id);
      if (!inPiece && !isHydrogenTemplate(fragment.template)) continue;
      for (const port of fragment.ports) {
        if (port.connectedTo || port.bondOrder !== 1) continue;
        (inPiece ? open : free).push({ fragmentId: fragment.id, portId: port.id });
      }
    }
    if (open.length === 0 || free.length < open.length) return false;
    const before = this.snapshot();
    // The fill's own joins push undo steps (and, at UNDO_LIMIT, shift the oldest out): the stack as it was is
    // put back whole afterwards, so one Undo still goes back to before the join that completed the match.
    const savedUndo = [...this.undoStack];
    const notice = this.notice;
    for (let i = 0; i < open.length; i++) {
      if (this.join(open[i], free[i], view)) continue;
      this.restore(before);
      this.undoStack = savedUndo;
      this.notice = notice;
      return false;
    }
    this.undoStack = savedUndo;
    this.notice = notice;
    return true;
  }

  /** His debug summaries: `name: smiles (open * = n)` per fragment. */
  summaries(): string[] {
    return this.fragments.map(fragment => `${fragment.name}: ${fragment.smiles} (open * = ${fragment.ports.filter(port => !port.connectedTo).length})`);
  }
}
