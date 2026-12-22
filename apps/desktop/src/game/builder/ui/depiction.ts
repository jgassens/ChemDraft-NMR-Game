/**
 * A tile's structure: a cleaned 2D depiction of the played target (OpenChemLib's own coordinates) with cut
 * marks on the cut bonds, the Start here piece highlighted and labelled, a cut/join target on every bond,
 * and, unless the molecule is one card, a Start here target on every atom.
 *
 * Bond indices are the cut indices of cuts.ts (OpenChemLib's, after explicit hydrogens are removed). The
 * coordinates come from a copy of that same molecule, and each bond is drawn between the copy's atoms only
 * after the copy is verified atom by atom (element and mass) and bond by bond (the bond between the same two
 * atoms, with the same order); a bond is never matched by its position in an array alone. A copy that does not
 * verify is not drawn: the tile says "Structure not drawn" and lists the cuts as text, and cut editing is off.
 */
import * as OCL from "openchemlib";
import { cutTarget, type BuilderFragments } from "../core/cuts";

const SVG_NS = "http://www.w3.org/2000/svg";
/** A bond on screen, CSS pixels. */
const BOND_PX = 46;
const PADDING = 26;
/** The tap target across a bond, CSS pixels (at least 24 px: the plan's minimum hit area). */
export const BOND_HIT_PX = 28;
/** The largest radius of an atom's Start here tap target on screen, CSS pixels. */
export const ATOM_HIT_RADIUS_PX = 22;
/** The largest atom-target radius as a share of the shortest bond touching that atom. */
export const ATOM_HIT_BOND_SHARE = 0.3;
/** How far from each end of a bond its tap target starts, as a share of the bond (the tile's drawing). */
export const TILE_HIT_INSET = 0.16;
/** The same in the enlarged cut view: shorter targets, so neighbouring bonds part at a smaller scale. */
export const ZOOM_HIT_INSET = 0.25;
/** The enlarged cut view's clear space between neighbouring tap targets, CSS pixels. */
export const ZOOM_CLEARANCE_PX = 4;
/** The enlarged cut view's largest scale (a drawing whose bonds cross cannot be parted by scaling). */
export const MAX_ZOOM = 8;

export interface DepictedAtom {
  x: number;
  y: number;
  label?: string;
}

export interface DepictedBond {
  index: number;
  from: number;
  to: number;
  order: number;
}

export type Depiction =
  | { status: "drawn"; width: number; height: number; atoms: DepictedAtom[]; bonds: DepictedBond[]; atomLabels: string[] }
  | { status: "declined"; reason: string };

export const NOT_DRAWN = "Structure not drawn: the Problem Setter could not lay it out bond for bond.";

const SUPERSCRIPT: Record<string, string> = { 0: "⁰", 1: "¹", 2: "²", 3: "³", 4: "⁴", 5: "⁵", 6: "⁶", 7: "⁷", 8: "⁸", 9: "⁹", "+": "⁺", "-": "⁻" };
const SUBSCRIPT: Record<string, string> = { 0: "₀", 1: "₁", 2: "₂", 3: "₃", 4: "₄", 5: "₅", 6: "₆", 7: "₇", 8: "₈", 9: "₉" };
const sup = (text: string) => [...text].map(char => SUPERSCRIPT[char] ?? char).join("");
const sub = (text: string) => [...text].map(char => SUBSCRIPT[char] ?? char).join("");

/** An atom's label: hetero atoms, charged or labelled atoms and lone carbons, with their hydrogens; else none. */
function atomLabel(molecule: OCL.Molecule, atom: number): string | undefined {
  const element = molecule.getAtomLabel(atom);
  const charge = molecule.getAtomCharge(atom);
  const mass = molecule.getAtomMass(atom);
  const hydrogens = molecule.getAllHydrogens(atom);
  if (element === "C" && charge === 0 && mass === 0 && molecule.getConnAtoms(atom) > 0) return undefined;
  const h = hydrogens === 0 ? "" : hydrogens === 1 ? "H" : `H${sub(String(hydrogens))}`;
  const chargeText = charge === 0 ? "" : sup(`${Math.abs(charge) === 1 ? "" : Math.abs(charge)}${charge > 0 ? "+" : "-"}`);
  return `${mass ? sup(String(mass)) : ""}${element}${h}${chargeText}`;
}

/** The atom labels of a target (index = atom), for accessible bond names. */
function elementOf(molecule: OCL.Molecule, atom: number): string {
  return molecule.getAtomLabel(atom);
}

const depictions = new Map<string, Depiction>();

/** The depiction of a target SMILES (cached). */
export function depictTargetSmiles(smiles: string): Depiction {
  let depiction = depictions.get(smiles);
  if (!depiction) {
    depiction = layOut(smiles);
    depictions.set(smiles, depiction);
  }
  return depiction;
}

function layOut(smiles: string): Depiction {
  let target: OCL.Molecule;
  let copy: OCL.Molecule;
  try {
    target = cutTarget(smiles).molecule;
    copy = target.getCompactCopy();
    copy.inventCoordinates();
  } catch {
    return { status: "declined", reason: NOT_DRAWN };
  }
  const atoms = target.getAllAtoms();
  if (copy.getAllAtoms() !== atoms || atoms === 0) return { status: "declined", reason: NOT_DRAWN };
  for (let atom = 0; atom < atoms; atom++) {
    if (copy.getAtomicNo(atom) !== target.getAtomicNo(atom) || copy.getAtomMass(atom) !== target.getAtomMass(atom)) {
      return { status: "declined", reason: NOT_DRAWN };
    }
  }
  const bonds: DepictedBond[] = [];
  for (let bond = 0; bond < target.getAllBonds(); bond++) {
    const from = target.getBondAtom(0, bond);
    const to = target.getBondAtom(1, bond);
    const inCopy = copy.getBond(from, to);
    if (inCopy < 0 || copy.getBondOrder(inCopy) !== target.getBondOrder(bond)) return { status: "declined", reason: NOT_DRAWN };
    bonds.push({ index: bond, from, to, order: target.getBondOrder(bond) });
  }
  const length = copy.getAllBonds() > 0 ? copy.getAverageBondLength(false) : 1;
  const scale = BOND_PX / (length > 0 ? length : 1);
  const xs = Array.from({ length: atoms }, (_, atom) => copy.getAtomX(atom) * scale);
  const ys = Array.from({ length: atoms }, (_, atom) => copy.getAtomY(atom) * scale);
  if (![...xs, ...ys].every(Number.isFinite)) return { status: "declined", reason: NOT_DRAWN };
  const minX = Math.min(...xs);
  const minY = Math.min(...ys);
  const placed = xs.map((x, atom) => ({ x: x - minX + PADDING, y: ys[atom]! - minY + PADDING, label: atomLabel(target, atom) }));
  return {
    status: "drawn",
    width: Math.max(...xs) - minX + 2 * PADDING,
    height: Math.max(...ys) - minY + 2 * PADDING,
    atoms: placed,
    bonds,
    atomLabels: Array.from({ length: atoms }, (_, atom) => elementOf(target, atom))
  };
}

function svgElement<K extends keyof SVGElementTagNameMap>(doc: Document, name: K, attributes: Record<string, string | number>): SVGElementTagNameMap[K] {
  const element = doc.createElementNS(SVG_NS, name);
  for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, String(value));
  return element;
}

export interface HitSegment {
  bond: number;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

/**
 * An atom target's radius in drawing units. At `scale`, and when a tile shrinks further to fit its card, its
 * on-screen radius is at most 22 px and 30% of the shortest bond touching the atom.
 */
export function atomHitRadius(depiction: Extract<Depiction, { status: "drawn" }>, atom: number, scale = 1): number {
  const centre = depiction.atoms[atom]!;
  let shortest = Infinity;
  for (const bond of depiction.bonds) {
    if (bond.from !== atom && bond.to !== atom) continue;
    const other = depiction.atoms[bond.from === atom ? bond.to : bond.from]!;
    shortest = Math.min(shortest, Math.hypot(other.x - centre.x, other.y - centre.y));
  }
  return Math.min(ATOM_HIT_RADIUS_PX / scale, shortest * ATOM_HIT_BOND_SHARE);
}

/**
 * Each bond's tap target as a segment in the drawing's own units (before any scale), clear of the atom targets.
 * Each end moves in by `inset` or by that atom's radius, whichever is greater, leaving at least the middle 40%.
 */
export function hitSegments(depiction: Extract<Depiction, { status: "drawn" }>, inset = TILE_HIT_INSET, scale = 1): HitSegment[] {
  return depiction.bonds.map(bond => {
    const a = depiction.atoms[bond.from]!;
    const b = depiction.atoms[bond.to]!;
    const length = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    const fromInset = Math.max(inset, atomHitRadius(depiction, bond.from, scale) / length);
    const toInset = Math.max(inset, atomHitRadius(depiction, bond.to, scale) / length);
    return { bond: bond.index, x1: a.x + (b.x - a.x) * fromInset, y1: a.y + (b.y - a.y) * fromInset, x2: b.x - (b.x - a.x) * toInset, y2: b.y - (b.y - a.y) * toInset };
  });
}

/** The shortest distance between two segments. */
export function segmentDistance(p: HitSegment, q: HitSegment): number {
  const point = (x: number, y: number, s: HitSegment) => {
    const dx = s.x2 - s.x1;
    const dy = s.y2 - s.y1;
    const length = dx * dx + dy * dy;
    const t = length === 0 ? 0 : Math.max(0, Math.min(1, ((x - s.x1) * dx + (y - s.y1) * dy) / length));
    return Math.hypot(x - (s.x1 + t * dx), y - (s.y1 + t * dy));
  };
  const cross = (ax: number, ay: number, bx: number, by: number, cx: number, cy: number) => (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
  const d1 = cross(p.x1, p.y1, p.x2, p.y2, q.x1, q.y1);
  const d2 = cross(p.x1, p.y1, p.x2, p.y2, q.x2, q.y2);
  const d3 = cross(q.x1, q.y1, q.x2, q.y2, p.x1, p.y1);
  const d4 = cross(q.x1, q.y1, q.x2, q.y2, p.x2, p.y2);
  if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) return 0;
  return Math.min(point(p.x1, p.y1, q), point(p.x2, p.y2, q), point(q.x1, q.y1, p), point(q.x2, q.y2, p));
}

/** The longest a bond is drawn in the enlarged cut view when the drawing is scaled up to fill it, CSS pixels. */
export const MAX_ZOOM_BOND_PX = 110;

/**
 * The enlarged cut view's scale for a drawing, at most MAX_ZOOM:
 * - at least the smallest scale (at least 1) at which no two bonds' tap targets (BOND_HIT_PX across,
 *   ZOOM_HIT_INSET or the scale-dependent atom radius from each bond end, kept that wide at any scale) overlap,
 *   with ZOOM_CLEARANCE_PX between them;
 * - and, given the view's size (CSS pixels; 0 when unknown), as large as fills the view's width (and its height),
 *   with no bond drawn longer than MAX_ZOOM_BOND_PX: a small molecule is enlarged, not left tile-sized. A larger
 *   scale only moves the tap targets further apart once the atom-radius inset reaches its fixed minimum.
 */
export function zoomScale(depiction: Extract<Depiction, { status: "drawn" }>, view: { width: number; height: number } = { width: 0, height: 0 }): number {
  let parting = 1;
  for (let pass = 0; pass < 24; pass++) {
    const segments = hitSegments(depiction, ZOOM_HIT_INSET, parting);
    let closest = Infinity;
    for (let i = 0; i < segments.length; i++) {
      for (let j = i + 1; j < segments.length; j++) closest = Math.min(closest, segmentDistance(segments[i]!, segments[j]!));
    }
    const needed = !Number.isFinite(closest) ? 1 : closest <= 0 ? MAX_ZOOM : Math.max(1, (BOND_HIT_PX + ZOOM_CLEARANCE_PX) / closest);
    const next = Math.max(parting, needed);
    if (Math.abs(next - parting) < 1e-9 || next >= MAX_ZOOM) {
      parting = next;
      break;
    }
    parting = next;
  }
  let fill = 1;
  if (view.width > 0 && depiction.width > 0) {
    fill = view.width / depiction.width;
    if (view.height > 0 && depiction.height > 0) fill = Math.min(fill, view.height / depiction.height);
    fill = Math.min(fill, MAX_ZOOM_BOND_PX / BOND_PX);
  }
  return Math.min(MAX_ZOOM, Math.max(parting, fill));
}

/** The Start here text's conservative box, including its white outline, in drawing units. */
export const START_LABEL_BOX_WIDTH = 64;
export const START_LABEL_BOX_HEIGHT = 18;
const START_LABEL_OBSTACLE_CLEARANCE = 4;

interface LabelBox {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

type PlainSegment = Omit<HitSegment, "bond">;

function expanded(box: LabelBox, amount: number): LabelBox {
  return { left: box.left - amount, right: box.right + amount, top: box.top - amount, bottom: box.bottom + amount };
}

function segmentIntersectsBox(segment: PlainSegment, box: LabelBox): boolean {
  let enter = 0;
  let leave = 1;
  const dx = segment.x2 - segment.x1;
  const dy = segment.y2 - segment.y1;
  for (const [origin, delta, minimum, maximum] of [
    [segment.x1, dx, box.left, box.right],
    [segment.y1, dy, box.top, box.bottom]
  ] as const) {
    if (delta === 0) {
      if (origin < minimum || origin > maximum) return false;
      continue;
    }
    const a = (minimum - origin) / delta;
    const b = (maximum - origin) / delta;
    enter = Math.max(enter, Math.min(a, b));
    leave = Math.min(leave, Math.max(a, b));
    if (enter > leave) return false;
  }
  return true;
}

function boxesIntersect(a: LabelBox, b: LabelBox): boolean {
  return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
}

function distanceToBox(x: number, y: number, box: LabelBox): number {
  const nearestX = Math.min(Math.max(x, box.left), box.right);
  const nearestY = Math.min(Math.max(y, box.top), box.bottom);
  return Math.hypot(x - nearestX, y - nearestY);
}

function circleIntersectsBox(cx: number, cy: number, radius: number, box: LabelBox): boolean {
  return distanceToBox(cx, cy, box) < radius;
}

function atomLabelBox(atom: DepictedAtom): LabelBox | undefined {
  if (!atom.label) return undefined;
  const halfWidth = Math.max(18, [...atom.label].length * 7) / 2;
  return { left: atom.x - halfWidth, right: atom.x + halfWidth, top: atom.y - 8, bottom: atom.y + 8 };
}

function rayBoxDistance(box: LabelBox, cx: number, cy: number, dx: number, dy: number): number {
  const horizontal = dx === 0 ? Infinity : (dx > 0 ? box.right - cx : cx - box.left) / Math.abs(dx);
  const vertical = dy === 0 ? Infinity : (dy > 0 ? box.bottom - cy : cy - box.top) / Math.abs(dy);
  return Math.min(horizontal, vertical);
}

function cutMarkSegment(a: DepictedAtom, b: DepictedAtom): PlainSegment {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const length = Math.hypot(dx, dy) || 1;
  const mx = (a.x + b.x) / 2;
  const my = (a.y + b.y) / 2;
  const nx = -dy / length;
  const ny = dx / length;
  return { x1: mx + nx * 9 - dx / length * 3, y1: my + ny * 9 - dy / length * 3, x2: mx - nx * 9 + dx / length * 3, y2: my - ny * 9 + dy / length * 3 };
}

function startLabelPosition(depiction: Extract<Depiction, { status: "drawn" }>, startAtoms: ReadonlySet<number>, cuts: ReadonlySet<number>): { x: number; y: number } | undefined {
  const { width, height, atoms, bonds } = depiction;
  if (width < START_LABEL_BOX_WIDTH || height < START_LABEL_BOX_HEIGHT) return undefined;
  const members = [...startAtoms].map(atom => atoms[atom]!);
  const memberBoxes = members.map(atom => atomLabelBox(atom) ?? { left: atom.x - 10, right: atom.x + 10, top: atom.y - 10, bottom: atom.y + 10 });
  const pieceBox = {
    left: Math.min(...memberBoxes.map(box => box.left)),
    right: Math.max(...memberBoxes.map(box => box.right)),
    top: Math.min(...memberBoxes.map(box => box.top)),
    bottom: Math.max(...memberBoxes.map(box => box.bottom))
  };
  const cx = (pieceBox.left + pieceBox.right) / 2;
  const cy = (pieceBox.top + pieceBox.bottom) / 2;
  const startLabelBox = { left: -START_LABEL_BOX_WIDTH / 2, right: START_LABEL_BOX_WIDTH / 2, top: -START_LABEL_BOX_HEIGHT / 2, bottom: START_LABEL_BOX_HEIGHT / 2 };
  const nearby: [number, number][] = [];
  const directions: [number, number][] = Array.from({ length: 32 }, (_, direction) => {
    const angle = direction * Math.PI / 16;
    return [Math.sin(angle), -Math.cos(angle)];
  });
  for (const box of [pieceBox, ...memberBoxes]) {
    const boxCx = (box.left + box.right) / 2;
    const boxCy = (box.top + box.bottom) / 2;
    for (const ring of [0.75, 1, 1.25, 1.5, 1.75, 2]) {
      for (const [dx, dy] of directions) {
        const distance = rayBoxDistance(box, boxCx, boxCy, dx, dy) + rayBoxDistance(startLabelBox, 0, 0, dx, dy) + ring * START_LABEL_BOX_HEIGHT;
        nearby.push([boxCx + dx * distance, boxCy + dy * distance]);
      }
    }
  }
  const candidates: [number, number][] = [
    ...nearby,
    [cx, START_LABEL_BOX_HEIGHT / 2], [cx, height - START_LABEL_BOX_HEIGHT / 2],
    [START_LABEL_BOX_WIDTH / 2, cy], [width - START_LABEL_BOX_WIDTH / 2, cy]
  ];
  const obstacles: PlainSegment[] = bonds.map(bond => {
    const a = atoms[bond.from]!;
    const b = atoms[bond.to]!;
    return { x1: a.x, y1: a.y, x2: b.x, y2: b.y };
  });
  for (const bond of bonds) if (cuts.has(bond.index)) obstacles.push(cutMarkSegment(atoms[bond.from]!, atoms[bond.to]!));
  const atomBoxes = atoms.flatMap(atom => {
    const box = atomLabelBox(atom);
    return box ? [box] : [];
  });
  let best: { x: number; y: number; distance: number } | undefined;
  let fallback: { x: number; y: number } | undefined;
  let markerFallback: { x: number; y: number } | undefined;
  for (const [candidateX, candidateY] of candidates) {
    const x = Math.min(Math.max(candidateX, START_LABEL_BOX_WIDTH / 2), width - START_LABEL_BOX_WIDTH / 2);
    const y = Math.min(Math.max(candidateY, START_LABEL_BOX_HEIGHT / 2), height - START_LABEL_BOX_HEIGHT / 2);
    const box = { left: x - START_LABEL_BOX_WIDTH / 2, right: x + START_LABEL_BOX_WIDTH / 2, top: y - START_LABEL_BOX_HEIGHT / 2, bottom: y + START_LABEL_BOX_HEIGHT / 2 };
    const padded = expanded(box, START_LABEL_OBSTACLE_CLEARANCE);
    if (obstacles.some(segment => segmentIntersectsBox(segment, padded))) continue;
    if (atomBoxes.some(atomBox => boxesIntersect(atomBox, box))) continue;
    if (atoms.some(atom => circleIntersectsBox(atom.x, atom.y, 10, box))) {
      markerFallback ??= { x, y };
      continue;
    }
    const nearest = atoms.reduce((best, atom, index) => {
      const distance = distanceToBox(atom.x, atom.y, box);
      return distance < best.distance ? { index, distance } : best;
    }, { index: -1, distance: Infinity });
    if (!startAtoms.has(nearest.index)) {
      fallback ??= { x, y };
      continue;
    }
    if (startAtoms.size === 1) return { x, y };
    if (!best || nearest.distance < best.distance) best = { x, y, distance: nearest.distance };
  }
  return best ?? fallback ?? markerFallback;
}

export interface TileDrawingOptions {
  /** Screen pixels per drawing unit (1 on a tile; zoomScale in the enlarged cut view). */
  scale?: number;
  /** Where each tap target starts along its bond (TILE_HIT_INSET; ZOOM_HIT_INSET in the enlarged view). */
  hitInset?: number;
  /** The atom the tutor chose for Start here, when they chose one. */
  startAtom?: number;
}

export interface TileDrawing {
  /** The SVG (drawn) or a paragraph with the reason and the cuts as text (declined). */
  element: Element;
  /** Whether cuts may be edited by tapping (only on a drawn structure). */
  editable: boolean;
}

/**
 * Draw a target's tile structure. `fragments` gives the cuts and the Start here piece (null for one card).
 * Every bond gets a focusable cut/join target (`data-bond`). A molecule with several cards also gives every atom
 * a focusable Start here target (`data-atom`), each labelled with its current state.
 */
export function drawTile(doc: Document, smiles: string, fragments: BuilderFragments, name: string, options: TileDrawingOptions = {}): TileDrawing {
  const scale = options.scale ?? 1;
  const inset = options.hitInset ?? TILE_HIT_INSET;
  const depiction = depictTargetSmiles(smiles);
  if (depiction.status === "declined") {
    const element = doc.createElement("p");
    element.className = "b-not-drawn";
    element.textContent = `${depiction.reason} Cut bonds (by number): ${fragments.cuts.length ? fragments.cuts.join(", ") : "none"}.`;
    return { element, editable: false };
  }
  const cuts = new Set(fragments.cuts);
  const startAtoms = new Set<number>();
  if (fragments.startHere !== null) {
    for (const atom of fragments.templates[0]!.atoms) if (atom.source !== undefined) startAtoms.add(atom.source);
  }
  const { width, height, atoms, bonds } = depiction;
  const atomChoice = fragments.startHere !== null;
  const svg = svgElement(doc, "svg", {
    viewBox: `0 0 ${width.toFixed(1)} ${height.toFixed(1)}`, width: (width * scale).toFixed(1), height: (height * scale).toFixed(1),
    role: "group", "aria-label": `Structure of ${name || "this problem"}; tap a single bond to cut or join it${atomChoice ? ", or an atom to start there" : ""}`, class: "b-structure"
  });
  // Start here: a soft halo under its atoms and bonds.
  const halo = svgElement(doc, "g", { class: "b-start-halo", "aria-hidden": "true" });
  for (const bond of bonds) {
    if (startAtoms.has(bond.from) && startAtoms.has(bond.to) && !cuts.has(bond.index)) {
      const a = atoms[bond.from]!;
      const b = atoms[bond.to]!;
      halo.append(svgElement(doc, "line", { x1: a.x, y1: a.y, x2: b.x, y2: b.y }));
    }
  }
  for (const atom of startAtoms) halo.append(svgElement(doc, "circle", { cx: atoms[atom]!.x, cy: atoms[atom]!.y, r: 9 }));
  svg.append(halo);
  // Bonds.
  const lines = svgElement(doc, "g", { class: "b-bonds", "aria-hidden": "true" });
  for (const bond of bonds) {
    const a = atoms[bond.from]!;
    const b = atoms[bond.to]!;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const length = Math.hypot(dx, dy) || 1;
    const shrink = (atom: DepictedAtom) => (atom.label ? 9 : 0) / length;
    const x1 = a.x + dx * shrink(a);
    const y1 = a.y + dy * shrink(a);
    const x2 = b.x - dx * shrink(b);
    const y2 = b.y - dy * shrink(b);
    const nx = -dy / length;
    const ny = dx / length;
    const offsets = bond.order === 3 ? [-4, 0, 4] : bond.order === 2 ? [-2.5, 2.5] : [0];
    for (const offset of offsets) {
      lines.append(svgElement(doc, "line", {
        x1: x1 + nx * offset, y1: y1 + ny * offset, x2: x2 + nx * offset, y2: y2 + ny * offset,
        class: cuts.has(bond.index) ? "b-bond b-bond-cut" : "b-bond"
      }));
    }
    if (cuts.has(bond.index)) {
      // The cut mark: a short stroke across the middle of the bond.
      lines.append(svgElement(doc, "line", { ...cutMarkSegment(a, b), class: "b-cut-mark" }));
    }
  }
  svg.append(lines);
  // Selection markers sit beneath the labels, so NH, O and other atom labels stay readable.
  if (atomChoice) {
    const atomTargets = svgElement(doc, "g", { class: "b-atom-targets", "aria-hidden": "true" });
    atoms.forEach((atom, index) => {
      atomTargets.append(svgElement(doc, "circle", {
        cx: atom.x, cy: atom.y, r: 10,
        class: options.startAtom === index ? "b-atom-target b-atom-target-chosen" : "b-atom-target"
      }));
    });
    svg.append(atomTargets);
  }
  // Atom labels.
  const labels = svgElement(doc, "g", { class: "b-atoms", "aria-hidden": "true" });
  atoms.forEach(atom => {
    if (!atom.label) return;
    labels.append(svgElement(doc, "circle", { cx: atom.x, cy: atom.y, r: 9, class: "b-atom-bg" }));
    const text = svgElement(doc, "text", { x: atom.x, y: atom.y, "text-anchor": "middle", "dominant-baseline": "central", class: "b-atom-label" });
    text.textContent = atom.label;
    labels.append(text);
  });
  svg.append(labels);
  if (fragments.startHere !== null && startAtoms.size > 0) {
    const position = startLabelPosition(depiction, startAtoms, cuts);
    if (position) {
      const tag = svgElement(doc, "text", { x: position.x, y: position.y, "text-anchor": "middle", "dominant-baseline": "central", class: "b-start-label" });
      tag.textContent = "Start here";
      svg.append(tag);
    }
  }
  // Bond targets come last, so they win wherever a wide bond stroke meets an atom target.
  const hits = svgElement(doc, "g", { class: "b-hits" });
  if (atomChoice) {
    atoms.forEach((atom, index) => {
      const chosen = options.startAtom === index;
      hits.append(svgElement(doc, "circle", {
        cx: atom.x, cy: atom.y, r: atomHitRadius(depiction, index, scale),
        class: "b-atom-hit", "data-atom": index, tabindex: 0, role: "button",
        "aria-pressed": String(chosen),
        "aria-label": `${depiction.atomLabels[index]} atom (atom ${index}), ${chosen ? "chosen Start here atom" : "make its piece Start here"}`
      }));
    });
  }
  const segments = hitSegments(depiction, inset, scale);
  bonds.forEach((bond, at) => {
    const segment = segments[at]!;
    const cut = cuts.has(bond.index);
    const kind = bond.order === 1 ? "single" : bond.order === 2 ? "double" : "triple";
    const hit = svgElement(doc, "line", {
      x1: segment.x1, y1: segment.y1, x2: segment.x2, y2: segment.y2,
      class: "b-bond-hit", "data-bond": bond.index, tabindex: 0, role: "button", "stroke-width": BOND_HIT_PX,
      "aria-pressed": String(cut),
      "aria-label": `${kind} bond ${depiction.atomLabels[bond.from]}–${depiction.atomLabels[bond.to]} (bond ${bond.index}), ${cut ? "cut" : "not cut"}`
    });
    hits.append(hit);
  });
  svg.append(hits);
  return { element: svg, editable: true };
}
