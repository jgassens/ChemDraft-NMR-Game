/**
 * Fragments mode (Mark Elliott's v7 page, section 5): fragments placed on the canvas, their open valences
 * ("ports"), click-to-join, bond cleavage and undo. Fragment 1 is fixed (the primary fragment); only the
 * cluster joined to it is the assembled structure, and its open valences become H.
 *
 * Every fragment and every joined cluster is a ChemDraft molecule: one chem-core MoleculeObject per
 * cluster on the page of a ChemDraft document, changed only by chem-core patches. An open valence is an
 * atom of the molecule on an ordinary bond of the port's order, so ChemDraft lays it out and counts it in
 * its host's valence exactly as Mark's labels did (an O with two open valences reads "O", not "OH2"); the
 * page restyles that bond as his dashed red stub (moleculeLayer.ts) and draws his red '*' badge over the
 * open-valence atom, whose own label is hidden. The open valences are left out of the structure that is
 * predicted and checked (structureDocument), where each becomes H. A hydrogen count a fragment's SMILES
 * states ([CH2]*, [NH2+]*) that ChemDraft would not derive is kept on the atom as its stated count. A
 * fragment of one heavy atom shows its label (CH3, OH) while nothing is joined to it.
 *
 * A join removes the two open-valence atoms, bonds the hosts and, when they were two clusters, merges the
 * two molecules into one; the joined molecule then gets ChemDraft's 2D layout. A break removes the bond,
 * gives each host its open valence back and splits the molecule when it comes apart. Positions are only
 * ever chosen by the layout or by moving (translating, turning) a whole cluster; the chemistry is exactly
 * the fragments' and the joins'.
 *
 * Nothing is ever drawn overlapping without saying so. After every join and break the changed clusters
 * must be sound: atoms of one cluster apart (MIN_ATOM_SEPARATION, and port badges clear of everything),
 * and every cluster's container box inside the free canvas and clear of every other box. When the layout
 * or the placement cannot manage that, the clusters are turned and moved to free places, the whole canvas
 * is repacked, and the drawing (molecules, badges and boxes alike) is shrunk (ZOOM_STEPS); when even that fails, the join or break is refused,
 * the previous state is kept and `notice` says why.
 *
 * Additions to his logic: a ring-closing join between two fragments already in one cluster (refused when
 * their atoms are already bonded), dragging a cluster, and the placement above.
 */
import { applyPatch, applyPatches, type ChemDraftDocument, type DocumentPatch, type MoleculeAtom, type MoleculeBond, type MoleculeObject } from "@chemdraft/chem-core";
import { atomicNumberForElementSymbol } from "@chemdraft/chem-core";
import { atomImplicitHydrogenCount } from "@chemdraft/layout-engine";
import { relayoutMolfile2D } from "@chemdraft/ocl-adapter";
import { applyNativeMoleculeEngineRelayout, cleanUpNativeMolecules2d } from "../../documentWorkflow";
import { OPEN_VALENCE, type FragmentTemplate } from "./fragments";
import { DRAWING_ZOOM, documentBondLength, emptyGameDocument, nativeMolecule, pageMolecules, withGraph, type Point } from "./molecule";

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
  isFixed: boolean;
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
 * The free part of the canvas, in canvas pixels: clusters are placed inside it, clear of `obstacles`
 * (page UI drawn over the canvas inside these bounds, such as the formula card at the top right).
 */
export interface LayoutArea {
  width: number;
  left: number;
  top: number;
  right: number;
  bottom: number;
  obstacles?: readonly Box[];
}

/** What the page measured, in canvas pixels (0 or absent when it has no size yet). */
export interface MeasuredLayout {
  /** The canvas's size. */
  width: number;
  height: number;
  /** Where the spectrum panel's top edge is on the canvas. */
  spectrumTop?: number;
  /** Where the fragment toolbar's right edge is on the canvas. */
  toolbarRight?: number;
  /** Other UI drawn over the canvas. */
  obstacles?: readonly Box[];
}

/** Padding of his cluster container box around the atoms at DRAWING_ZOOM (it shrinks with the drawing). */
export const CLUSTER_PAD = 28;
/** Radius of his '*' badge on an open valence at DRAWING_ZOOM, canvas pixels (it shrinks with the drawing; fragmentCanvas.ts draws it). */
export const PORT_BADGE_RADIUS = 11;
/** Atoms closer than this many bond lengths count as drawn on one spot. */
export const MIN_ATOM_SEPARATION = 0.6;
/** Canvas pixels per page unit the fragments are drawn at, largest first: the canvas shrinks the drawing only when it must. */
export const ZOOM_STEPS = [DRAWING_ZOOM, 1.6, 1.45, 1.3, 1.15, 1] as const;
const PLACEMENT_GAP = 10;
const PLACEMENT_STEP = 10;
/** Turns (degrees) tried when a cluster does not fit where it is. */
const TURNS = [0, 90, -90, 180, 30, -30, 60, -60, 120, -120, 150, -150];
const UNDO_LIMIT = 30;
const ORDER_NAMES = ["single", "double", "triple"] as const;

const orderName = (order: number) => ORDER_NAMES[Math.min(3, Math.max(1, order)) - 1];

/** Why a join or break was refused (`notice`). */
export const ALREADY_BONDED_NOTICE = "Those two atoms are already bonded, so these open valences cannot be joined.";
export const NO_ROOM_NOTICE = "There is no room on the canvas to draw that without fragments overlapping, so it was not done. Make the window larger or move fragments apart, then try again.";
export const NO_LAYOUT_NOTICE = "ChemDraft could not lay that structure out without atoms overlapping, so it was not done.";
export const LOAD_OVERLAP_NOTICE = "The fragments do not all fit on this canvas without overlapping. Make the window larger and press Reset.";
export const BOND_ORDER_NOTICE = "Those open valences have different bond orders (single, double, triple), so they cannot be joined.";

/** Margin kept between the clusters and the canvas edges or the UI over it, canvas pixels. */
const AREA_MARGIN = 12;
/** His top margin (clear of the mode switch). */
const AREA_TOP = 56;
/** The spectrum panel's gap to the canvas's bottom edge (bottom-3 in the markup). */
const SPECTRUM_BOTTOM_GAP = 12;

/**
 * The free area from what the page measured: the canvas less its margins, above the spectrum panel's real
 * top edge, right of the toolbar, and clear of every other overlaying UI box. With no size yet, his
 * 960 x 660 canvas with 320 px for the spectrum. Never extends past the canvas.
 */
export function measuredLayoutArea(measured: MeasuredLayout): LayoutArea {
  const width = measured.width > 0 ? measured.width : 960;
  const height = measured.height > 0 ? measured.height : 660;
  const spectrumTop = measured.spectrumTop !== undefined && measured.spectrumTop > 0 ? Math.min(measured.spectrumTop, height) : height - 320 + AREA_MARGIN;
  const left = Math.max(AREA_MARGIN, (measured.toolbarRight ?? 0) + 8);
  const right = Math.max(left, width - AREA_MARGIN);
  const bottom = Math.max(AREA_TOP, spectrumTop - AREA_MARGIN);
  const obstacles = (measured.obstacles ?? [])
    .filter(box => box.maxX > box.minX && box.maxY > box.minY && boxesOverlap(box, { minX: left, minY: AREA_TOP, maxX: right, maxY: bottom }))
    .map(box => ({ minX: box.minX - 8, minY: box.minY - 8, maxX: box.maxX + 8, maxY: box.maxY + 8 }));
  return { width, left, top: AREA_TOP, right, bottom, ...(obstacles.length > 0 ? { obstacles } : {}) };
}

/** The free area of a canvas `width` x `height` with a `spectrumHeight` panel at its foot (his 320 px when 0). */
export function defaultLayoutArea(width = 0, height = 0, spectrumHeight = 0, toolbarRight = 0): LayoutArea {
  const h = height > 0 ? height : 660;
  return measuredLayoutArea({
    width, height, toolbarRight, ...(spectrumHeight > 0 ? { spectrumTop: h - SPECTRUM_BOTTOM_GAP - spectrumHeight } : {})
  });
}

export function boxesOverlap(a: Box, b: Box, gap = 0): boolean {
  return a.minX < b.maxX + gap && b.minX < a.maxX + gap && a.minY < b.maxY + gap && b.minY < a.maxY + gap;
}

function overlapArea(a: Box, b: Box): number {
  const w = Math.min(a.maxX, b.maxX) - Math.max(a.minX, b.minX);
  const h = Math.min(a.maxY, b.maxY) - Math.max(a.minY, b.minY);
  return w > 0 && h > 0 ? w * h : 0;
}

const EPSILON = 0.001;
const insideArea = (box: Box, area: LayoutArea) =>
  box.minX >= area.left - EPSILON && box.maxX <= area.right + EPSILON && box.minY >= area.top - EPSILON && box.maxY <= area.bottom + EPSILON &&
  !(area.obstacles ?? []).some(obstacle => boxesOverlap(box, obstacle));

/** Candidate positions along one axis: from `prefer` onwards, then from the start up to it. */
function axisPositions(start: number, end: number, size: number, prefer: number): number[] {
  const positions: number[] = [];
  if (start + size > end + EPSILON) return positions;
  const from = Math.max(start, Math.min(prefer, end - size));
  for (let p = from; p + size <= end + EPSILON; p += PLACEMENT_STEP) positions.push(p);
  for (let p = start; p < from; p += PLACEMENT_STEP) positions.push(p);
  if (!positions.some(p => Math.abs(p - (end - size)) < EPSILON)) positions.push(end - size);
  return positions;
}

/**
 * Where to put a box (given at its current position) so that it lies inside the area and clear of every
 * box in `occupied`: rows top to bottom from `preferY`, each from `preferX` rightwards and then from the
 * area's left edge. Returns the offset to apply, or null when there is no such place.
 */
export function findFreeOffset(box: Box, occupied: readonly Box[], area: LayoutArea, preferX = area.left, preferY = area.top): Point | null {
  const width = box.maxX - box.minX;
  const height = box.maxY - box.minY;
  const xs = axisPositions(area.left, area.right, width, preferX);
  const ys = axisPositions(area.top, area.bottom, height, preferY);
  const obstacles = area.obstacles ?? [];
  for (const y of ys) {
    for (const x of xs) {
      const candidate = { minX: x, minY: y, maxX: x + width, maxY: y + height };
      if (!occupied.some(other => boxesOverlap(candidate, other, PLACEMENT_GAP)) && !obstacles.some(other => boxesOverlap(candidate, other))) {
        return { x: x - box.minX, y: y - box.minY };
      }
    }
  }
  return null;
}

/** The offset that puts the box inside the area with the least overlap of `occupied` (a last resort, never silent). */
function leastOverlapOffset(box: Box, occupied: readonly Box[], area: LayoutArea, preferX: number, preferY: number): Point {
  const width = box.maxX - box.minX;
  const height = box.maxY - box.minY;
  const xs = axisPositions(area.left, area.right, width, preferX);
  const ys = axisPositions(area.top, area.bottom, height, preferY);
  if (xs.length === 0) xs.push(area.left);
  if (ys.length === 0) ys.push(area.top);
  let best: Point = { x: xs[0] - box.minX, y: ys[0] - box.minY };
  let bestOverlap = Infinity;
  for (const y of ys) {
    for (const x of xs) {
      const candidate = { minX: x, minY: y, maxX: x + width, maxY: y + height };
      const overlap = [...occupied, ...(area.obstacles ?? [])].reduce((sum, other) => sum + overlapArea(candidate, other), 0);
      if (overlap < bestOverlap) {
        bestOverlap = overlap;
        best = { x: x - box.minX, y: y - box.minY };
      }
    }
  }
  return best;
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
  zoom: number;
  overcrowded: boolean;
}

function cloneFragments(fragments: readonly PlacedFragment[]): PlacedFragment[] {
  return fragments.map(fragment => ({
    ...fragment,
    atomIds: [...fragment.atomIds],
    ports: fragment.ports.map(port => ({ ...port, connectedTo: port.connectedTo ? { ...port.connectedTo } : null }))
  }));
}

export class FragmentAssembly {
  document: ChemDraftDocument = emptyGameDocument("nmr-match-fragments");
  fragments: PlacedFragment[] = [];
  undoStack: Snapshot[] = [];
  /** Canvas pixels per page unit (one of ZOOM_STEPS). */
  zoom: number = DRAWING_ZOOM;
  /** Why the last load, join or break could not be drawn as asked (shown on the page), or null. */
  notice: string | null = null;
  /** The last deal could not place every cluster without overlap (LOAD_OVERLAP_NOTICE stands until that is resolved). */
  private overcrowded = false;
  /** Hydrogen counts fragments' SMILES state where ChemDraft would derive another, by atom id. */
  private statedHydrogens = new Map<string, number>();
  private nextClusterId = 0;

  get molecules(): MoleculeObject[] {
    return pageMolecules(this.document);
  }

  private get bondLength(): number {
    return documentBondLength(this.document);
  }

  /** Padding of the cluster container boxes at the current zoom: his 28 px, less as the drawing shrinks. */
  get clusterPad(): number {
    return CLUSTER_PAD * this.zoom / DRAWING_ZOOM;
  }

  /** Radius of the '*' badges at the current zoom. */
  get badgeRadius(): number {
    return PORT_BADGE_RADIUS * this.zoom / DRAWING_ZOOM;
  }

  toCanvas(point: Point): Point {
    return { x: point.x * this.zoom, y: point.y * this.zoom };
  }

  /** His loadProblem fragment set-up: each fragment a ChemDraft molecule in ChemDraft's layout, placed so that no two overlap. */
  load(templates: readonly FragmentTemplate[], area: LayoutArea): void {
    this.undoStack = [];
    this.nextClusterId = 0;
    this.notice = null;
    this.overcrowded = false;
    this.statedHydrogens = new Map();
    this.zoom = DRAWING_ZOOM;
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
      return { id: idx, name: template.name, smiles: template.smiles, isFixed: idx === 0, template, atomIds: ids, ports };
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
    for (const zoom of ZOOM_STEPS) {
      this.setZoom(zoom);
      if (this.packAll(area, true)) {
        if (!laidOutEverywhere) this.notice = NO_LAYOUT_NOTICE;
        return;
      }
    }
    // Nothing fits even at the smallest drawing: place what fits, the rest where it overlaps least, and say so.
    this.packAll(area, true, true);
    this.overcrowded = true;
    this.notice = LOAD_OVERLAP_NOTICE;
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

  /** The connected clusters, each in fragment order, starting with the primary one. */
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

  isAnchored(cluster: ReadonlySet<number>): boolean {
    return [...cluster].some(id => this.fragment(id)?.isFixed);
  }

  hasJoinedBonds(): boolean {
    return this.fragments.some(fragment => fragment.ports.some(port => port.connectedTo !== null));
  }

  private snapshot(): Snapshot {
    return { document: this.document, fragments: cloneFragments(this.fragments), zoom: this.zoom, overcrowded: this.overcrowded };
  }

  private restore(snapshot: Snapshot): void {
    this.document = snapshot.document;
    this.fragments = snapshot.fragments;
    this.zoom = snapshot.zoom;
    this.overcrowded = snapshot.overcrowded;
  }

  /** Put back the state before a refused change and say why. Returns false (the change did not happen). */
  private refuse(snapshot: Snapshot, notice: string): false {
    this.restore(snapshot);
    this.notice = notice;
    return false;
  }

  /** Restore the state before the last join or break (refitted to `area` when given: the canvas may have changed since). */
  undo(area?: LayoutArea): boolean {
    const previous = this.undoStack.pop();
    if (!previous) return false;
    this.restore(previous);
    this.notice = this.overcrowded ? LOAD_OVERLAP_NOTICE : null;
    if (area) this.fit(area);
    return true;
  }

  /** The notice a new join or break starts from: only the standing overcrowded-deal warning survives it. */
  private clearNotice(): void {
    this.notice = this.overcrowded ? LOAD_OVERLAP_NOTICE : null;
  }

  /** Whether every cluster is drawn soundly inside the area: atoms and badges apart, boxes inside it and clear of each other. */
  allPlacedSoundly(area: LayoutArea): boolean {
    return this.molecules.every(molecule => this.placedSoundly(molecule.id, area));
  }

  /**
   * Fit the drawing to a changed free area (the window was resized, or a panel moved): kept as it is when
   * every cluster is still sound inside it, else repacked at the largest drawing that fits; when none
   * fits, packed as well as can be with LOAD_OVERLAP_NOTICE. Not an undo step. Returns whether it moved anything.
   */
  fit(area: LayoutArea): boolean {
    if (this.molecules.length === 0 || this.allPlacedSoundly(area)) return false;
    for (const zoom of ZOOM_STEPS) {
      this.setZoom(zoom);
      if (this.packAll(area, false)) {
        this.overcrowded = false;
        if (this.notice === LOAD_OVERLAP_NOTICE) this.notice = null;
        return true;
      }
    }
    this.packAll(area, false, true);
    this.overcrowded = true;
    this.notice = LOAD_OVERLAP_NOTICE;
    return true;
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
   * His joinTwoPorts: join two open valences of equal bond order on different fragments. Two clusters
   * become one molecule (the anchored one's, or the first's), first docked so that the moving host sits on
   * the anchor's open valence facing it; two fragments already in one cluster close a ring, unless their
   * atoms are already bonded (refused with a notice: the ports would be used up without a bond). The
   * joined molecule then gets ChemDraft's layout and a sound place. Returns whether they joined.
   */
  join(refA: PortRef, refB: PortRef, area: LayoutArea = defaultLayoutArea()): boolean {
    this.clearNotice();
    const portA = this.port(refA);
    const portB = this.port(refB);
    if (!portA || !portB) return false;
    if (portA.fragmentId === portB.fragmentId) return false;
    if (portA.connectedTo || portB.connectedTo) return false;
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
    const joined: MoleculeBond = {
      id: joinBondId(refA, refB), fromAtomId: portA.hostAtomId, toAtomId: portB.hostAtomId, order: orderName(portA.bondOrder)
    };
    const keepAtoms = (atoms: readonly MoleculeAtom[]) => atoms.filter(atom => !stars.has(atom.id));
    const keepBonds = (bonds: readonly MoleculeBond[]) => bonds.filter(bond => !stars.has(bond.fromAtomId) && !stars.has(bond.toAtomId));
    let survivor = objectA.id;
    if (objectA.id === objectB.id) {
      this.update(objectA.id, keepAtoms(objectA.atoms), [...keepBonds(objectA.bonds), joined]);
    } else {
      let anchor = { port: portA, molecule: objectA };
      let moving = { port: portB, molecule: objectB };
      if (!this.isAnchored(this.fragmentsOf(objectA)) && this.isAnchored(this.fragmentsOf(objectB))) {
        [anchor, moving] = [moving, anchor];
      }
      const position = (molecule: MoleculeObject, id: string) => molecule.atoms.find(atom => atom.id === id)!;
      const anchorHost = position(anchor.molecule, anchor.port.hostAtomId);
      const anchorStar = position(anchor.molecule, anchor.port.starAtomId);
      const movingHost = position(moving.molecule, moving.port.hostAtomId);
      const movingStar = position(moving.molecule, moving.port.starAtomId);
      // Dock: turn the moving cluster so its open valence points back at the anchor's host, and put its host
      // where the anchor's open valence was. Only a starting point: the layout below decides the drawing.
      const turn = Math.atan2(anchorHost.y - anchorStar.y, anchorHost.x - anchorStar.x) -
        Math.atan2(movingStar.y - movingHost.y, movingStar.x - movingHost.x);
      const cos = Math.cos(turn);
      const sin = Math.sin(turn);
      const docked = moving.molecule.atoms.map(atom => {
        const dx = atom.x - movingHost.x;
        const dy = atom.y - movingHost.y;
        return { ...atom, x: anchorStar.x + dx * cos - dy * sin, y: anchorStar.y + dx * sin + dy * cos };
      });
      survivor = anchor.molecule.id;
      this.update(
        survivor,
        [...keepAtoms(anchor.molecule.atoms), ...keepAtoms(docked)],
        [...keepBonds(anchor.molecule.bonds), ...keepBonds(moving.molecule.bonds), joined],
        [{ op: "removeObject", objectId: moving.molecule.id }]
      );
    }
    portA.connectedTo = { fragmentId: portB.fragmentId, portId: portB.id };
    portB.connectedTo = { fragmentId: portA.fragmentId, portId: portA.id };
    const laid = this.laidOut(this.document, survivor);
    if (!laid) return this.refuse(before, NO_LAYOUT_NOTICE);
    this.document = laid;
    if (!this.settle([survivor], area)) return this.refuse(before, NO_ROOM_NOTICE);
    return this.succeeded(before);
  }

  /**
   * His breakJoinedBond: cut a joined bond and give both hosts their open valence back, each along the cut
   * bond. When the molecule comes apart, the unanchored part becomes a molecule of its own and moves to
   * a free place on the right (his x of at least 72% of the width); a ring bond leaves one molecule, which
   * gets ChemDraft's layout again. Refused with a notice, the previous state kept, when it cannot be
   * drawn soundly.
   */
  breakBond(fragAId: number, portAId: string, area: LayoutArea): boolean {
    this.clearNotice();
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
      if (!this.settle([molecule.id], area)) return this.refuse(before, NO_ROOM_NOTICE);
      return this.succeeded(before);
    }
    const inB = (id: string) => sideB.has(id);
    const fragmentsA = new Set(atoms.filter(atom => !inB(atom.id)).map(atom => fragmentOfAtom(atom.id)));
    // His choice of the part that moves: A's side unless it is anchored, else B's side.
    const moveA = !this.isAnchored(fragmentsA);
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
    const prefer = { x: Math.max(460, area.width * 0.72), y: this.containerBox(splitId).minY - 24 };
    if (!this.settle([splitId, molecule.id], area, new Map([[splitId, prefer]]))) return this.refuse(before, NO_ROOM_NOTICE);
    return this.succeeded(before);
  }

  /**
   * After a join or break: the state before it becomes an undo step, and an overcrowded deal stays flagged
   * until every cluster is placed soundly.
   */
  private succeeded(before: Snapshot): true {
    this.undoStack.push(before);
    if (this.undoStack.length > UNDO_LIMIT) this.undoStack.shift();
    if (this.overcrowded && this.molecules.every(molecule => this.placedSoundlyAnywhere(molecule.id))) this.overcrowded = false;
    this.notice = this.overcrowded ? LOAD_OVERLAP_NOTICE : null;
    return true;
  }

  /** A cluster drawn soundly, wherever it is: its atoms apart, its box clear of every other box. */
  private placedSoundlyAnywhere(objectId: string): boolean {
    const box = this.containerBox(objectId);
    return this.moleculeSound(this.moleculeById(objectId)) && !this.boxesExcept(objectId).some(other => boxesOverlap(box, other));
  }

  /** Every cluster's padded box except one. */
  private boxesExcept(objectId: string): Box[] {
    return this.molecules.filter(molecule => molecule.id !== objectId).map(molecule => this.containerBox(molecule.id));
  }

  /** A cluster drawn soundly where it is: its atoms apart, its box inside the area and clear of every other box. */
  private placedSoundly(objectId: string, area: LayoutArea): boolean {
    const box = this.containerBox(objectId);
    return this.moleculeSound(this.moleculeById(objectId)) && insideArea(box, area) &&
      !this.boxesExcept(objectId).some(other => boxesOverlap(box, other));
  }

  /**
   * Put a cluster in a free place (inside the area, clear of `occupied`), turning it when it does not fit
   * as it is. Leaves it unchanged and returns false when there is no such place.
   */
  private placeCluster(objectId: string, occupied: readonly Box[], area: LayoutArea, prefer: Point): boolean {
    const original = this.moleculeById(objectId);
    for (const turn of TURNS) {
      if (turn !== 0) this.rotateMolecule(original, turn);
      const box = this.containerBox(objectId);
      const offset = findFreeOffset(box, occupied, area, prefer.x, prefer.y);
      if (offset) {
        this.translateMolecule(objectId, offset.x, offset.y);
        return true;
      }
    }
    this.document = applyPatch(this.document, { op: "updateObject", objectId, changes: { atoms: original.atoms, x: original.x, y: original.y } });
    return false;
  }

  /** Turn a molecule (as `original` was) about its centre. */
  private rotateMolecule(original: MoleculeObject, degrees: number): void {
    const xs = original.atoms.map(atom => atom.x);
    const ys = original.atoms.map(atom => atom.y);
    const cx = (Math.min(...xs) + Math.max(...xs)) / 2;
    const cy = (Math.min(...ys) + Math.max(...ys)) / 2;
    const cos = Math.cos(degrees * Math.PI / 180);
    const sin = Math.sin(degrees * Math.PI / 180);
    const atoms = original.atoms.map(atom => ({
      ...atom, x: cx + (atom.x - cx) * cos - (atom.y - cy) * sin, y: cy + (atom.x - cx) * sin + (atom.y - cy) * cos
    }));
    this.document = applyPatch(this.document, { op: "updateObject", objectId: original.id, changes: { atoms } });
  }

  /** Move a cluster by the least that puts its box inside the area (when it is small enough to fit). */
  private clampInto(objectId: string, area: LayoutArea): void {
    const box = this.containerBox(objectId);
    const dx = box.minX < area.left ? area.left - box.minX : box.maxX > area.right ? Math.max(area.left - box.minX, area.right - box.maxX) : 0;
    const dy = box.minY < area.top ? area.top - box.minY : box.maxY > area.bottom ? Math.max(area.top - box.minY, area.bottom - box.maxY) : 0;
    this.translateMolecule(objectId, dx, dy);
  }

  /**
   * Make the changed clusters (`focus`) sound: the anchored one moved into the area, a loose one moved
   * (and turned) to a free place, every cluster one of them now covers moved off it. When that is not
   * enough, the whole canvas is repacked, at smaller drawings if need be. Returns false when nothing works
   * (the caller restores the previous state).
   */
  private settle(focus: readonly string[], area: LayoutArea, prefer = new Map<string, Point>()): boolean {
    const anchored = this.objectOfFragment(0);
    const changed = new Set(focus);
    for (const id of focus) {
      if (id === anchored) this.clampInto(id, area);
      else if (!this.placedSoundly(id, area)) {
        const box = this.containerBox(id);
        this.placeCluster(id, this.boxesExcept(id), area, prefer.get(id) ?? { x: box.minX, y: box.minY });
      }
    }
    for (const molecule of this.molecules) {
      if (changed.has(molecule.id) || molecule.id === anchored) continue;
      const box = this.containerBox(molecule.id);
      if (![...changed].some(id => boxesOverlap(box, this.containerBox(id), PLACEMENT_GAP))) continue;
      this.placeCluster(molecule.id, this.boxesExcept(molecule.id), area, { x: box.minX, y: box.minY });
      changed.add(molecule.id);
    }
    // An overcrowded deal must come out of the edit fitting everywhere, not only where it changed: an edit
    // never commits overlapping clusters, even ones the deal already had.
    if ([...changed].every(id => this.placedSoundly(id, area)) && (!this.overcrowded || this.allPlacedSoundly(area))) return true;
    for (const zoom of ZOOM_STEPS.filter(step => step <= this.zoom + EPSILON)) {
      this.setZoom(zoom);
      if (this.packAll(area, false)) {
        this.overcrowded = false;
        return true;
      }
    }
    return false;
  }

  /** Change the drawing's scale, keeping the anchored cluster's centre where it is on the canvas. */
  private setZoom(zoom: number): void {
    if (zoom === this.zoom) return;
    const anchored = this.objectOfFragment(0) ?? this.molecules[0]?.id;
    if (!anchored) {
      this.zoom = zoom;
      return;
    }
    const box = this.moleculeBox(anchored);
    const centre = { x: (box.minX + box.maxX) / 2, y: (box.minY + box.maxY) / 2 };
    this.zoom = zoom;
    const next = this.moleculeBox(anchored);
    this.translateMolecule(anchored, centre.x - (next.minX + next.maxX) / 2, centre.y - (next.minY + next.maxY) / 2);
  }

  /**
   * Place every cluster afresh: the anchored one (on a fresh deal at his fixed spot, x = 34% of the width,
   * y = max(135, 56% of the free height)) inside the area, then the others in fragment order in free
   * places, starting in the right part of the canvas as his column at 68% does. Returns whether every
   * cluster found a sound place; with `bestEffort` one that found none goes where it overlaps least.
   */
  private packAll(area: LayoutArea, fresh: boolean, bestEffort = false): boolean {
    let ok = true;
    const occupied: Box[] = [];
    const anchored = this.objectOfFragment(0);
    const order = [...new Set(this.fragments.map(fragment => this.objectOfFragment(fragment.id)).filter((id): id is string => !!id))];
    for (const objectId of order) {
      if (objectId === anchored) {
        if (fresh) {
          const box = this.containerBox(objectId);
          this.translateMolecule(objectId, area.width * 0.34 - (box.minX + box.maxX) / 2, Math.max(135, area.bottom * 0.56) - (box.minY + box.maxY) / 2);
        }
        this.clampInto(objectId, area);
        if (!insideArea(this.containerBox(objectId), area)) {
          // Clamped onto overlaying UI: the nearest free place instead.
          const box = this.containerBox(objectId);
          this.placeCluster(objectId, occupied, area, { x: box.minX, y: box.minY });
        }
        const box = this.containerBox(objectId);
        if (!insideArea(box, area) || !this.moleculeSound(this.moleculeById(objectId))) ok = false;
      } else {
        const prefer = { x: area.width * 0.55, y: area.top };
        if (!this.placeCluster(objectId, occupied, area, prefer)) {
          ok = false;
          if (bestEffort) {
            const box = this.containerBox(objectId);
            const offset = leastOverlapOffset(box, occupied, area, prefer.x, prefer.y);
            this.translateMolecule(objectId, offset.x, offset.y);
          }
        } else if (!this.moleculeSound(this.moleculeById(objectId))) {
          ok = false;
        }
      }
      if (!ok && !bestEffort) return false;
      occupied.push(this.containerBox(objectId));
    }
    return ok;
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

  /** Move every fragment of the cluster holding `fragmentId` (canvas pixels). */
  moveCluster(fragmentId: number, dx: number, dy: number): void {
    const objectId = this.objectOfFragment(fragmentId);
    if (objectId) this.translateMolecule(objectId, dx, dy);
  }

  /** Bounding box of a molecule's atoms in canvas pixels, padded. */
  moleculeBox(objectId: string, pad = 0): Box {
    const molecule = this.moleculeById(objectId);
    const xs = molecule.atoms.map(atom => atom.x * this.zoom);
    const ys = molecule.atoms.map(atom => atom.y * this.zoom);
    return { minX: Math.min(...xs) - pad, minY: Math.min(...ys) - pad, maxX: Math.max(...xs) + pad, maxY: Math.max(...ys) + pad };
  }

  /** A molecule's container box as drawn (padded by clusterPad). */
  containerBox(objectId: string): Box {
    return this.moleculeBox(objectId, this.clusterPad);
  }

  /** His cluster container box (the drawn rounded rectangle is this box padded by clusterPad). */
  clusterBox(cluster: ReadonlySet<number>, pad = 0): Box {
    const objectId = this.objectOfFragment([...cluster][0]);
    return objectId ? this.moleculeBox(objectId, pad) : { minX: 0, minY: 0, maxX: 0, maxY: 0 };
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

  /** His hitTestOpenPort: the nearest open valence within 20 px. */
  hitTestOpenPort(mx: number, my: number): PortRef | null {
    let best: PortRef | null = null;
    let bestDist = 20;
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

  /** His hitTestJoinedBond: the nearest joined bond within 16 px. */
  hitTestJoinedBond(mx: number, my: number): JoinedBondRef | null {
    let best: JoinedBondRef | null = null;
    let bestDist = 16;
    for (const { fragment, port, other, otherPort } of this.joinedBonds()) {
      const posA = this.atomPosition(port.hostAtomId);
      const posB = this.atomPosition(otherPort.hostAtomId);
      if (!posA || !posB) continue;
      const dx = posB.x - posA.x;
      const dy = posB.y - posA.y;
      const lenSq = dx * dx + dy * dy;
      if (!lenSq) continue;
      const t = Math.max(0, Math.min(1, ((mx - posA.x) * dx + (my - posA.y) * dy) / lenSq));
      const d = Math.hypot(mx - (posA.x + t * dx), my - (posA.y + t * dy));
      if (d < bestDist) {
        bestDist = d;
        best = { fragAId: fragment.id, portAId: port.id, fragBId: other.id, portBId: otherPort.id };
      }
    }
    return best;
  }

  /** The fragment whose cluster box (as drawn) contains the point; the topmost drawn cluster wins. */
  hitTestCluster(mx: number, my: number): number | null {
    const clusters = this.clusters();
    for (let i = clusters.length - 1; i >= 0; i--) {
      const box = this.clusterBox(clusters[i], this.clusterPad);
      if (mx >= box.minX && mx <= box.maxX && my >= box.minY && my <= box.maxY) return [...clusters[i]][0];
    }
    return null;
  }

  /** Open valences left on the primary cluster (they count as H). */
  openValencesOnPrimary(): number {
    return [...this.cluster(0)].reduce((sum, id) => sum + (this.fragment(id)?.ports.filter(port => !port.connectedTo).length ?? 0), 0);
  }

  /** Fragments that are not part of the primary cluster (his "distractor fragments unused"). */
  unusedFragments(): number {
    return this.fragments.length - this.cluster(0).size;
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

  /** His buildCombinedAssembledGraph: a document holding only the primary cluster's molecule, as drawn. */
  primaryDocument(): ChemDraftDocument {
    if (this.fragments.length === 0) return emptyGameDocument("nmr-match-fragments");
    const primary = this.objectOfFragment(0);
    const others = this.molecules.filter(molecule => molecule.id !== primary);
    return others.length === 0 ? this.document : applyPatches(this.document, others.map(molecule => ({ op: "removeObject" as const, objectId: molecule.id })));
  }

  /**
   * The assembled structure: the primary cluster with each open valence turned into exactly one H per unit
   * of its bond order. On an ordinary host the open valence's atom and bond are removed and the host's
   * implicit hydrogens fill it, as they always did. Where that would not give exactly those hydrogens (a
   * host that states its count, [CH]; or one whose element's default valence derives fewer, P or S with
   * open valences beyond it) each open valence becomes explicit H atoms bonded to the host instead, so
   * nothing depends on the element's default valence. This is what is predicted and checked.
   */
  structureDocument(): ChemDraftDocument {
    const document = this.primaryDocument();
    const primary = this.objectOfFragment(0);
    const molecule = pageMolecules(document).find(entry => entry.id === primary);
    if (!molecule) return document;
    const stars = this.openValenceAtomIds();
    const open = new Map<string, Port[]>();
    for (const fragment of this.fragments) {
      for (const port of fragment.ports) {
        if (!port.connectedTo && stars.has(port.starAtomId)) open.set(port.hostAtomId, [...(open.get(port.hostAtomId) ?? []), port]);
      }
    }
    const starless = molecule.bonds.filter(bond => !stars.has(bond.fromAtomId) && !stars.has(bond.toAtomId));
    const kept = molecule.atoms.filter(atom => !stars.has(atom.id));
    const explicitHosts = new Set<string>();
    for (const [hostId, ports] of open) {
      const host = molecule.atoms.find(atom => atom.id === hostId);
      if (!host) continue;
      if (host.hydrogenCount !== undefined) {
        explicitHosts.add(hostId);
        continue;
      }
      // The host's hydrogens with its open valences drawn, plus one per unit of their orders, against what
      // its implicit count comes to once they are gone.
      const own = atomImplicitHydrogenCount(host, molecule.bonds, molecule.atoms);
      const derived = atomImplicitHydrogenCount(host, starless, kept);
      if (own === undefined || derived !== own + ports.reduce((sum, port) => sum + port.bondOrder, 0)) explicitHosts.add(hostId);
    }
    const atoms: MoleculeAtom[] = [...kept];
    const bonds: MoleculeBond[] = [...starless];
    for (const hostId of explicitHosts) {
      const host = molecule.atoms.find(atom => atom.id === hostId)!;
      for (const port of open.get(hostId)!) {
        const star = molecule.atoms.find(atom => atom.id === port.starAtomId)!;
        for (let k = 0; k < port.bondOrder; k++) {
          // Each H on the open valence's spot (the next ones nudged towards the host, never on one spot).
          const t = k / (port.bondOrder + 1);
          const id = k === 0 ? star.id : `${star.id}_h${k}`;
          atoms.push({ id, element: "H", formalCharge: 0, x: star.x + (host.x - star.x) * t, y: star.y + (host.y - star.y) * t });
          bonds.push({ id: `${star.id}_hbond${k}`, fromAtomId: hostId, toAtomId: id, order: "single" });
        }
      }
    }
    // A fresh page: an update that removes bonds at an atom would drop the counts it states (chem-core's
    // hint clearing), and those counts are exactly what must be read.
    const structure = emptyGameDocument("nmr-match-structure");
    if (atoms.length === 0) return structure;
    return applyPatch(structure, { op: "addObject", pageId: structure.pages[0].id, object: withGraph(molecule, atoms, bonds) });
  }

  /** His debug summaries: `name: smiles (open * = n)` per fragment. */
  summaries(): string[] {
    return this.fragments.map(fragment => `${fragment.name}: ${fragment.smiles} (open * = ${fragment.ports.filter(port => !port.connectedTo).length})`);
  }
}
