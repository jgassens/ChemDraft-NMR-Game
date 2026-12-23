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
/** Extra room above and below the drawing, so the Start here label fits beside a top or bottom atom. */
const LABEL_ROOM = 7;
const LABEL_TOP_PADDING = PADDING + LABEL_ROOM;
/**
 * The drawn shapes' sizes in drawing units, shared by the SVG and the Start here label's placement. builder.css
 * must not set a stroke width or a radius on these shapes: it would override these and the two would disagree.
 */
const BOND_STROKE_WIDTH = 1.8;
const CUT_MARK_STROKE_WIDTH = 3;
/** An atom label's white backing, which is also how far its bonds stop short of the atom. */
const ATOM_BACKGROUND_RADIUS = 9;
const ATOM_MARKER_RADIUS = 10;
const ATOM_MARKER_STROKE_WIDTH = 1.2;
const CHOSEN_ATOM_MARKER_STROKE_WIDTH = 2;
const LARGEST_MARKER_RADIUS = ATOM_MARKER_RADIUS + CHOSEN_ATOM_MARKER_STROKE_WIDTH / 2;
/**
 * The Start here highlight under its piece: a disc on each atom, wide enough to show as a ring round the atom's
 * label backing and marker (the Start here label stays at least 14.6 from every atom centre, so it never hides
 * that ring), and a band as wide as the discs on each uncut bond between them, so the piece reads as one shape.
 * Well inside PADDING, so it never leaves the frame.
 */
export const START_HIGHLIGHT_RADIUS = 14;
export const START_HIGHLIGHT_BOND_WIDTH = 2 * START_HIGHLIGHT_RADIUS;
/** The tap target across a bond, CSS pixels (at least 24 px: the plan's minimum hit area). */
export const BOND_HIT_PX = 28;
/**
 * An atom's Start here tap target on screen, CSS pixels: its radius is this, or the painted marker's radius where
 * the drawing is scaled up past it, whichever is larger (atomHitRadius).
 */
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
  const drawnWidth = Math.max(...xs) - minX + 2 * PADDING;
  // A drawing narrower than the Start here label is centred in a frame as wide as the label.
  const width = Math.max(drawnWidth, START_LABEL_BOX_WIDTH);
  const left = PADDING + (width - drawnWidth) / 2;
  const placed = xs.map((x, atom) => ({ x: x - minX + left, y: ys[atom]! - minY + LABEL_TOP_PADDING, label: atomLabel(target, atom) }));
  return {
    status: "drawn",
    width,
    height: Math.max(...ys) - minY + 2 * LABEL_TOP_PADDING,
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
 * An atom target's radius in drawing units: ATOM_HIT_RADIUS_PX on screen at `scale`, or the painted marker's radius
 * (LARGEST_MARKER_RADIUS) where that is larger (in Zoom above scale 2), so a tap anywhere on the marker chooses the
 * atom; and never more than 30% of the shortest bond touching the atom, so the bond targets keep their middle 40%.
 * With full-length bonds the marker's radius is inside ZOOM_HIT_INSET, so their bond targets and Zoom scales are as
 * before. Caged molecules drawn with very short bonds (twistane, bicyclo[2.2.2]octane) stay capped by that 30%,
 * and there the target is smaller than the marker. Growing to the marker stops half way to the nearest other atom,
 * so where a cage draws two unbonded atoms close together (camphor), one's target never takes taps on the other.
 */
export function atomHitRadius(depiction: Extract<Depiction, { status: "drawn" }>, atom: number, scale = 1): number {
  const centre = depiction.atoms[atom]!;
  let nearest = Infinity;
  depiction.atoms.forEach((other, index) => {
    if (index !== atom) nearest = Math.min(nearest, Math.hypot(other.x - centre.x, other.y - centre.y));
  });
  let shortest = Infinity;
  for (const bond of depiction.bonds) {
    if (bond.from !== atom && bond.to !== atom) continue;
    const other = depiction.atoms[bond.from === atom ? bond.to : bond.from]!;
    shortest = Math.min(shortest, Math.hypot(other.x - centre.x, other.y - centre.y));
  }
  return Math.min(Math.max(ATOM_HIT_RADIUS_PX / scale, Math.min(LARGEST_MARKER_RADIUS, nearest / 2)), shortest * ATOM_HIT_BOND_SHARE);
}

/**
 * Each bond's tap target as a segment in the drawing's own units (before any scale). With atom targets drawn
 * (`atomChoice`), it is clear of them: each end moves in by `inset` or by that atom's radius, whichever is greater,
 * leaving at least the middle 40%, and its ends are square (bondHitLineCap). Without atom targets, each end moves in
 * by `inset` only and its ends are round, so the target reaches the atoms.
 */
export function hitSegments(depiction: Extract<Depiction, { status: "drawn" }>, inset = TILE_HIT_INSET, scale = 1, atomChoice = true): HitSegment[] {
  return depiction.bonds.map(bond => {
    const a = depiction.atoms[bond.from]!;
    const b = depiction.atoms[bond.to]!;
    const length = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    const fromInset = atomChoice ? Math.max(inset, atomHitRadius(depiction, bond.from, scale) / length) : inset;
    const toInset = atomChoice ? Math.max(inset, atomHitRadius(depiction, bond.to, scale) / length) : inset;
    return { bond: bond.index, x1: a.x + (b.x - a.x) * fromInset, y1: a.y + (b.y - a.y) * fromInset, x2: b.x - (b.x - a.x) * toInset, y2: b.y - (b.y - a.y) * toInset };
  });
}

/** A bond target's line ends: square beside atom targets, which they must not overlap; else round. */
export function bondHitLineCap(atomChoice: boolean): "butt" | "round" {
  return atomChoice ? "butt" : "round";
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
 *   ZOOM_HIT_INSET or, with atom targets (`atomChoice`), the scale-dependent atom radius from each bond end, kept
 *   that wide at any scale) overlap, with ZOOM_CLEARANCE_PX between them; this holds for round ends too;
 * - and, given the view's size (CSS pixels; 0 when unknown), as large as fills the view's width (and its height),
 *   with no bond drawn longer than MAX_ZOOM_BOND_PX: a small molecule is enlarged, not left tile-sized. A larger
 *   scale only moves the tap targets further apart once the atom-radius inset reaches its fixed minimum.
 */
export function zoomScale(depiction: Extract<Depiction, { status: "drawn" }>, view: { width: number; height: number } = { width: 0, height: 0 }, atomChoice = true): number {
  let parting = 1;
  for (let pass = 0; pass < 24; pass++) {
    const segments = hitSegments(depiction, ZOOM_HIT_INSET, parting, atomChoice);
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
/** The clear space between that box and every drawn shape, in drawing units. */
export const START_LABEL_OBSTACLE_CLEARANCE = 4;

export interface LabelBox {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

type PlainSegment = Omit<HitSegment, "bond">;

interface Point {
  x: number;
  y: number;
}

/**
 * One shape of a structure drawing, in drawing units. A line's visible extent is `strokeWidth / 2` around its
 * segment (round caps); a circle's is `r + strokeWidth / 2`; an atom label's is its text box.
 */
export type DrawnShape =
  | (PlainSegment & { kind: "line"; role: "bond" | "cut-mark"; bond: number; strokeWidth: number; className: string })
  | { kind: "circle"; role: "atom-marker" | "atom-background"; atom: number; cx: number; cy: number; r: number; strokeWidth: number; className: string }
  | { kind: "text"; role: "atom-label"; atom: number; x: number; y: number; text: string; box: LabelBox; className: string };

function atomLabelBox(atom: DepictedAtom): LabelBox | undefined {
  if (!atom.label) return undefined;
  const halfWidth = Math.max(18, [...atom.label].length * 7) / 2;
  return { left: atom.x - halfWidth, right: atom.x + halfWidth, top: atom.y - 8, bottom: atom.y + 8 };
}

/** The cut mark: a short stroke across the middle of the bond. */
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

/**
 * Every bond line, cut mark, atom marker and atom label of a drawing, in painting order. drawTile draws exactly
 * this list and the Start here label is placed against exactly this list, so the two cannot disagree. Stroke
 * widths live here (as SVG attributes), never in builder.css, which only colours these shapes.
 */
export function drawnShapes(depiction: Extract<Depiction, { status: "drawn" }>, cuts: ReadonlySet<number>, atomChoice: boolean, startAtom?: number): DrawnShape[] {
  const { atoms, bonds } = depiction;
  const shapes: DrawnShape[] = [];
  for (const bond of bonds) {
    const a = atoms[bond.from]!;
    const b = atoms[bond.to]!;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const length = Math.hypot(dx, dy) || 1;
    const shrink = (atom: DepictedAtom) => (atom.label ? ATOM_BACKGROUND_RADIUS : 0) / length;
    const x1 = a.x + dx * shrink(a);
    const y1 = a.y + dy * shrink(a);
    const x2 = b.x - dx * shrink(b);
    const y2 = b.y - dy * shrink(b);
    const nx = -dy / length;
    const ny = dx / length;
    const offsets = bond.order === 3 ? [-4, 0, 4] : bond.order === 2 ? [-2.5, 2.5] : [0];
    for (const offset of offsets) {
      shapes.push({
        kind: "line", role: "bond", bond: bond.index, strokeWidth: BOND_STROKE_WIDTH,
        x1: x1 + nx * offset, y1: y1 + ny * offset, x2: x2 + nx * offset, y2: y2 + ny * offset,
        className: cuts.has(bond.index) ? "b-bond b-bond-cut" : "b-bond"
      });
    }
    if (cuts.has(bond.index)) {
      shapes.push({ kind: "line", role: "cut-mark", bond: bond.index, strokeWidth: CUT_MARK_STROKE_WIDTH, ...cutMarkSegment(a, b), className: "b-cut-mark" });
    }
  }
  if (atomChoice) {
    atoms.forEach((atom, index) => {
      const chosen = startAtom === index;
      shapes.push({
        kind: "circle", role: "atom-marker", atom: index, cx: atom.x, cy: atom.y, r: ATOM_MARKER_RADIUS,
        strokeWidth: chosen ? CHOSEN_ATOM_MARKER_STROKE_WIDTH : ATOM_MARKER_STROKE_WIDTH,
        className: chosen ? "b-atom-target b-atom-target-chosen" : "b-atom-target"
      });
    });
  }
  atoms.forEach((atom, index) => {
    const box = atomLabelBox(atom);
    if (!atom.label || !box) return;
    shapes.push({ kind: "circle", role: "atom-background", atom: index, cx: atom.x, cy: atom.y, r: ATOM_BACKGROUND_RADIUS, strokeWidth: 0, className: "b-atom-bg" });
    shapes.push({ kind: "text", role: "atom-label", atom: index, x: atom.x, y: atom.y, text: atom.label, box, className: "b-atom-label" });
  });
  return shapes;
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

function distanceToBox(x: number, y: number, box: LabelBox): number {
  const dx = Math.max(box.left - x, x - box.right, 0);
  const dy = Math.max(box.top - y, y - box.bottom, 0);
  return Math.sqrt(dx * dx + dy * dy);
}

function distanceToSegment(x: number, y: number, segment: PlainSegment): number {
  const dx = segment.x2 - segment.x1;
  const dy = segment.y2 - segment.y1;
  const length = dx * dx + dy * dy;
  const t = length === 0 ? 0 : Math.max(0, Math.min(1, ((x - segment.x1) * dx + (y - segment.y1) * dy) / length));
  return Math.hypot(x - (segment.x1 + t * dx), y - (segment.y1 + t * dy));
}

/** The distance from a box to a shape's visible edge (0 when they touch or overlap). */
function shapeDistance(shape: DrawnShape, box: LabelBox): number {
  if (shape.kind === "circle") return Math.max(0, distanceToBox(shape.cx, shape.cy, box) - (shape.r + shape.strokeWidth / 2));
  if (shape.kind === "text") {
    return Math.hypot(Math.max(shape.box.left - box.right, box.left - shape.box.right, 0), Math.max(shape.box.top - box.bottom, box.top - shape.box.bottom, 0));
  }
  if (segmentIntersectsBox(shape, box)) return 0;
  // Apart, the closest pair has a segment end or a box corner in it.
  const centreline = Math.min(
    distanceToBox(shape.x1, shape.y1, box), distanceToBox(shape.x2, shape.y2, box),
    distanceToSegment(box.left, box.top, shape), distanceToSegment(box.right, box.top, shape),
    distanceToSegment(box.left, box.bottom, shape), distanceToSegment(box.right, box.bottom, shape)
  );
  return Math.max(0, centreline - shape.strokeWidth / 2);
}

function startLabelBox(x: number, y: number): LabelBox {
  return { left: x - START_LABEL_BOX_WIDTH / 2, right: x + START_LABEL_BOX_WIDTH / 2, top: y - START_LABEL_BOX_HEIGHT / 2, bottom: y + START_LABEL_BOX_HEIGHT / 2 };
}

/** A shape with the box around everything within START_LABEL_OBSTACLE_CLEARANCE of it, for a cheap first test. */
interface Obstacle {
  shape: DrawnShape;
  reach: LabelBox;
}

function obstacleOf(shape: DrawnShape): Obstacle {
  const [extent, around] = shape.kind === "text" ? [shape.box, 0]
    : shape.kind === "circle" ? [{ left: shape.cx, right: shape.cx, top: shape.cy, bottom: shape.cy }, shape.r + shape.strokeWidth / 2]
    : [{ left: Math.min(shape.x1, shape.x2), right: Math.max(shape.x1, shape.x2), top: Math.min(shape.y1, shape.y2), bottom: Math.max(shape.y1, shape.y2) }, shape.strokeWidth / 2];
  // One unit more than needed, so rounding here never decides; shapeDistance does.
  const reach = around + START_LABEL_OBSTACLE_CLEARANCE + 1;
  return { shape, reach: { left: extent.left - reach, right: extent.right + reach, top: extent.top - reach, bottom: extent.bottom + reach } };
}

function rayBoxDistance(box: LabelBox, cx: number, cy: number, dx: number, dy: number): number {
  const horizontal = dx === 0 ? Infinity : (dx > 0 ? box.right - cx : cx - box.left) / Math.abs(dx);
  const vertical = dy === 0 ? Infinity : (dy > 0 ? box.bottom - cy : cy - box.top) / Math.abs(dy);
  return Math.min(horizontal, vertical);
}

/**
 * The spot a one-atom piece's label had before labels were checked against the drawn shapes, kept wherever it is
 * clear so those labels stay put. It works in the frame of that time (LABEL_ROOM shorter above and below) and
 * tests at most 196 spots, against bond centrelines and bare marker circles; the caller applies the real test.
 */
function earlierSingleAtomSpot(depiction: Extract<Depiction, { status: "drawn" }>, member: number, cuts: ReadonlySet<number>): Point | undefined {
  const { width, atoms, bonds } = depiction;
  const top = LABEL_ROOM;
  const bottom = depiction.height - LABEL_ROOM;
  const atom = atoms[member]!;
  const own = atomLabelBox(atom) ?? { left: atom.x - 10, right: atom.x + 10, top: atom.y - 10, bottom: atom.y + 10 };
  const candidates: Point[] = [];
  for (const ring of [0.75, 1, 1.25, 1.5, 1.75, 2]) {
    for (let direction = 0; direction < 32; direction++) {
      const angle = direction * Math.PI / 16;
      const dx = Math.sin(angle);
      const dy = -Math.cos(angle);
      const distance = rayBoxDistance(own, atom.x, atom.y, dx, dy) + rayBoxDistance(startLabelBox(0, 0), 0, 0, dx, dy) + ring * START_LABEL_BOX_HEIGHT;
      candidates.push({ x: atom.x + dx * distance, y: atom.y + dy * distance });
    }
  }
  candidates.push({ x: atom.x, y: top }, { x: atom.x, y: bottom }, { x: 0, y: atom.y }, { x: width, y: atom.y });
  const segments: PlainSegment[] = bonds.map(bond => ({ x1: atoms[bond.from]!.x, y1: atoms[bond.from]!.y, x2: atoms[bond.to]!.x, y2: atoms[bond.to]!.y }));
  for (const bond of bonds) if (cuts.has(bond.index)) segments.push(cutMarkSegment(atoms[bond.from]!, atoms[bond.to]!));
  const labelBoxes = atoms.flatMap(other => atomLabelBox(other) ?? []);
  let fallback: Point | undefined;
  let markerFallback: Point | undefined;
  for (const candidate of candidates) {
    const x = Math.min(Math.max(candidate.x, START_LABEL_BOX_WIDTH / 2), width - START_LABEL_BOX_WIDTH / 2);
    const y = Math.min(Math.max(candidate.y, top + START_LABEL_BOX_HEIGHT / 2), bottom - START_LABEL_BOX_HEIGHT / 2);
    const box = startLabelBox(x, y);
    const padded = { left: box.left - 4, right: box.right + 4, top: box.top - 4, bottom: box.bottom + 4 };
    if (segments.some(segment => segmentIntersectsBox(segment, padded))) continue;
    if (labelBoxes.some(other => other.left < box.right && other.right > box.left && other.top < box.bottom && other.bottom > box.top)) continue;
    const distances = atoms.map(other => distanceToBox(other.x, other.y, box));
    const nearest = Math.min(...distances);
    if (nearest < 10) markerFallback ??= { x, y };
    else if (distances.indexOf(nearest) !== member) fallback ??= { x, y };
    else return { x, y };
  }
  return fallback ?? markerFallback;
}

/**
 * The centres of the piece's rings, smallest ring first: rings of any size whose bonds are all uncut and between
 * atoms of the piece. For every two such bonds that meet at an atom, the ring is the shortest way back between
 * their other ends that avoids that atom; at most one centre per atom of the drawing is returned.
 */
function pieceRingCentres(depiction: Extract<Depiction, { status: "drawn" }>, piece: ReadonlySet<number>, cuts: ReadonlySet<number>): Point[] {
  const { atoms, bonds } = depiction;
  const neighbours: number[][] = atoms.map(() => []);
  for (const bond of bonds) {
    if (cuts.has(bond.index) || !piece.has(bond.from) || !piece.has(bond.to)) continue;
    neighbours[bond.from]!.push(bond.to);
    neighbours[bond.to]!.push(bond.from);
  }
  const rings = new Map<string, number[]>();
  neighbours.forEach((ends, corner) => {
    ends.forEach((from, at) => {
      if (at === ends.length - 1) return;
      const before = new Map<number, number>([[from, corner]]);
      const queue = [from];
      for (let next = 0; next < queue.length; next++) {
        for (const other of neighbours[queue[next]!]!) {
          if (other === corner || before.has(other)) continue;
          before.set(other, queue[next]!);
          queue.push(other);
        }
      }
      for (const to of ends.slice(at + 1)) {
        if (!before.has(to)) continue;
        const ring = [corner];
        for (let atom = to; atom !== corner; atom = before.get(atom)!) ring.push(atom);
        rings.set([...ring].sort((a, b) => a - b).join(), ring);
      }
    });
  });
  return [...rings.values()].sort((a, b) => a.length - b.length).slice(0, atoms.length).map(ring => ({
    x: ring.reduce((sum, atom) => sum + atoms[atom]!.x, 0) / ring.length,
    y: ring.reduce((sum, atom) => sum + atoms[atom]!.y, 0) / ring.length
  }));
}

/** How far along a ray from a point the label's centre is when its box is exactly `gap` from that point. */
function labelCentreDistance(dx: number, dy: number, gap: number): number {
  const ax = Math.abs(dx);
  const ay = Math.abs(dy);
  const halfWidth = START_LABEL_BOX_WIDTH / 2;
  const halfHeight = START_LABEL_BOX_HEIGHT / 2;
  // Such centres form a rounded rectangle: its flat top or bottom, its flat sides, or else a corner arc.
  if (ay > 0 && ax * (halfHeight + gap) / ay <= halfWidth) return (halfHeight + gap) / ay;
  if (ax > 0 && ay * (halfWidth + gap) / ax <= halfHeight) return (halfWidth + gap) / ax;
  const along = ax * halfWidth + ay * halfHeight;
  return along + Math.sqrt(Math.max(0, along * along - (halfWidth * halfWidth + halfHeight * halfHeight - gap * gap)));
}

/** The direction from an atom (clockwise from straight above) of a spot pushed straight away from it until just clear of its marker. */
function nudgedAngle(atom: Point, spot: Point): number {
  const box = startLabelBox(spot.x, spot.y);
  const dx = Math.min(Math.max(atom.x, box.left), box.right) - atom.x;
  const dy = Math.min(Math.max(atom.y, box.top), box.bottom) - atom.y;
  const gap = Math.hypot(dx, dy);
  const push = gap === 0 ? 0 : Math.max(0, AROUND_GAPS[0]! - gap) / gap;
  return Math.atan2(spot.x + dx * push - atom.x, atom.y - (spot.y + dy * push));
}

/** The directions tried around each piece atom: 24, and up to 4 times as many while the piece stays within 40 x 24. */
const DIRECTIONS = 24;
const FULL_SEARCH_ATOMS = 40;
const directionsAround = (pieceAtoms: number) => DIRECTIONS * Math.max(1, Math.min(4, Math.floor(FULL_SEARCH_ATOMS / pieceAtoms)));
/** The label's distances from an atom's centre: just clear of a chosen marker (a hair more, for rounding), then further out. */
const AROUND_GAPS = [0.000001, 3, 7, 13].map(extra => LARGEST_MARKER_RADIUS + START_LABEL_OBSTACLE_CLEARANCE + extra);
const GRID_COLUMNS = 16;
const GRID_ROWS = 10;
/** A spot replaces an earlier one only when it is closer by more than this, so rounding never picks the winner. */
const CLOSER_BY = 0.0001;

export interface StartLabelSpot extends Point {
  /** Which step of the search placed it. */
  by: "earlier" | "ring" | "beside" | "closest";
  /** How many spots were tested against the drawn shapes. */
  evaluated: number;
}

/** The most spots startLabelPosition tests for a drawing of `atoms` atoms: 4,041 at 40 atoms. */
export function startLabelSpotLimit(atoms: number): number {
  return 1 + atoms + Math.max(FULL_SEARCH_ATOMS, atoms) * DIRECTIONS * AROUND_GAPS.length + GRID_COLUMNS * GRID_ROWS;
}

/**
 * Where the Start here label goes: its centre, always inside the frame and START_LABEL_OBSTACLE_CLEARANCE from
 * every drawn shape. The first of these that is clear:
 * - for a one-atom piece, the spot it had before (earlierSingleAtomSpot), when it is beside the piece;
 * - the centre of one of the piece's own uncut rings, when it is beside the piece;
 * - the spot closest to the piece among those around its atoms that are beside the piece;
 * - the spot closest to the piece among those of a grid over the frame that are beside the piece;
 * - the spot closest to the piece among all of those around its atoms and on the grid.
 * Beside the piece means that the atom nearest to the label is in the piece.
 *
 * Around an atom the search starts straight above it, or for a one-atom piece in its earlier spot's direction, and
 * turns away from there to both sides, so
 * a label that only just failed the test moves only just enough to pass.
 *
 * Bounded: the earlier spot, at most one ring centre per atom, 24 directions x 4 distances for each of 40 atoms (or
 * of the piece's, if more), and 16 x 10 grid spots: at most 4,041 spots for up to 40 atoms.
 */
export function startLabelPosition(depiction: Extract<Depiction, { status: "drawn" }>, startAtoms: ReadonlySet<number>, cuts: ReadonlySet<number>, shapes: readonly DrawnShape[]): StartLabelSpot {
  const { width, height, atoms } = depiction;
  const obstacles = shapes.map(obstacleOf);
  const members = [...startAtoms].map(atom => atoms[atom]!);
  const others = atoms.filter((_, atom) => !startAtoms.has(atom));
  const nearest = (points: readonly DepictedAtom[], box: LabelBox) => {
    let least = Infinity;
    for (const atom of points) {
      // Most atoms are already further away in one direction alone.
      if (box.left - atom.x >= least || atom.x - box.right >= least || box.top - atom.y >= least || atom.y - box.bottom >= least) continue;
      least = Math.min(least, distanceToBox(atom.x, atom.y, box));
    }
    return least;
  };
  const isBeside = (box: LabelBox) => nearest(members, box) < nearest(others, box);
  const isClear = (box: LabelBox) => box.left >= 0 && box.top >= 0 && box.right <= width && box.bottom <= height
    && obstacles.every(({ shape, reach }) => box.right < reach.left || box.left > reach.right || box.bottom < reach.top || box.top > reach.bottom
      || shapeDistance(shape, box) >= START_LABEL_OBSTACLE_CLEARANCE);
  let evaluated = 0;

  let firstAngle = 0;
  if (startAtoms.size === 1) {
    const earlier = earlierSingleAtomSpot(depiction, [...startAtoms][0]!, cuts);
    evaluated++;
    if (earlier) {
      const box = startLabelBox(earlier.x, earlier.y);
      if (isClear(box) && isBeside(box)) return { ...earlier, by: "earlier", evaluated };
      firstAngle = nudgedAngle(members[0]!, earlier);
    }
  }

  for (const centre of pieceRingCentres(depiction, startAtoms, cuts)) {
    evaluated++;
    const box = startLabelBox(centre.x, centre.y);
    if (isClear(box) && isBeside(box)) return { ...centre, by: "ring", evaluated };
  }

  let beside: (Point & { distance: number }) | undefined;
  let closest: (Point & { distance: number }) | undefined;
  const consider = (candidateX: number, candidateY: number) => {
    evaluated++;
    // A spot over the frame's edge moves to the edge.
    const x = Math.min(Math.max(candidateX, START_LABEL_BOX_WIDTH / 2), width - START_LABEL_BOX_WIDTH / 2);
    const y = Math.min(Math.max(candidateY, START_LABEL_BOX_HEIGHT / 2), height - START_LABEL_BOX_HEIGHT / 2);
    const box = startLabelBox(x, y);
    const distance = nearest(members, box);
    const beatsBeside = !beside || distance < beside.distance - CLOSER_BY;
    // Once a spot beside the piece is known, only a better one beside it matters.
    if (beside ? !beatsBeside : closest && distance >= closest.distance - CLOSER_BY && nearest(others, box) <= distance) return;
    if (!isClear(box)) return;
    if (!closest || distance < closest.distance - CLOSER_BY) closest = { x, y, distance };
    if (beatsBeside && distance < nearest(others, box)) beside = { x, y, distance };
  };
  const count = directionsAround(members.length);
  const directions = Array.from({ length: count }, (_, step) => {
    // Alternately to either side of the first direction, so among equally close spots the one nearest to it wins.
    const turn = step % 2 === 1 ? (step + 1) / 2 : -step / 2;
    const angle = firstAngle + turn * 2 * Math.PI / count;
    return { dx: Math.sin(angle), dy: -Math.cos(angle) };
  });
  for (const gap of AROUND_GAPS) {
    const offsets = directions.map(({ dx, dy }) => {
      const distance = labelCentreDistance(dx, dy, gap);
      return { x: dx * distance, y: dy * distance };
    });
    for (const atom of members) for (const offset of offsets) consider(atom.x + offset.x, atom.y + offset.y);
    // Spots further out could only be closer by the difference between two marker outlines (0.4).
    if (beside && beside.distance <= gap + CLOSER_BY) break;
  }
  if (!beside) {
    for (let row = 0; row < GRID_ROWS; row++) {
      for (let column = 0; column < GRID_COLUMNS; column++) {
        consider(
          START_LABEL_BOX_WIDTH / 2 + (width - START_LABEL_BOX_WIDTH) * column / (GRID_COLUMNS - 1),
          START_LABEL_BOX_HEIGHT / 2 + (height - START_LABEL_BOX_HEIGHT) * row / (GRID_ROWS - 1)
        );
      }
    }
  }
  if (beside) return { x: beside.x, y: beside.y, by: "beside", evaluated };
  // The grid always finds a clear spot: its first row is clear in every drawing. The label's bottom edge is at 18
  // there, so a shape must stay below 22, that is, reach at most 11 above the topmost atom's centre, which is
  // LABEL_TOP_PADDING (33) from the top. A chosen marker reaches 10 + 1, an atom label 8, a triple bond's outer
  // line 4 + 0.9, and a cut mark hypot(9, 3) + 1.5 = 10.99 above its bond's midpoint.
  return { x: closest!.x, y: closest!.y, by: "closest", evaluated };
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
    // Unrounded: the Start here label may touch the frame's edge, so the frame drawn must be the one it was placed in.
    viewBox: `0 0 ${width} ${height}`, width: (width * scale).toFixed(1), height: (height * scale).toFixed(1),
    role: "group", "aria-label": `Structure of ${name || "this problem"}; tap a single bond to cut or join it${atomChoice ? ", or an atom to start there" : ""}`, class: "b-structure"
  });
  // Start here: a soft highlight under its atoms and bonds.
  const halo = svgElement(doc, "g", { class: "b-start-halo", "aria-hidden": "true" });
  for (const bond of bonds) {
    if (startAtoms.has(bond.from) && startAtoms.has(bond.to) && !cuts.has(bond.index)) {
      const a = atoms[bond.from]!;
      const b = atoms[bond.to]!;
      halo.append(svgElement(doc, "line", { x1: a.x, y1: a.y, x2: b.x, y2: b.y, "stroke-width": START_HIGHLIGHT_BOND_WIDTH, "stroke-linecap": "round" }));
    }
  }
  for (const atom of startAtoms) halo.append(svgElement(doc, "circle", { cx: atoms[atom]!.x, cy: atoms[atom]!.y, r: START_HIGHLIGHT_RADIUS }));
  svg.append(halo);
  // Bonds and cut marks.
  const shapes = drawnShapes(depiction, cuts, atomChoice, options.startAtom);
  const lines = svgElement(doc, "g", { class: "b-bonds", "aria-hidden": "true" });
  for (const shape of shapes) {
    if (shape.kind !== "line") continue;
    lines.append(svgElement(doc, "line", { x1: shape.x1, y1: shape.y1, x2: shape.x2, y2: shape.y2, "stroke-width": shape.strokeWidth, class: shape.className }));
  }
  svg.append(lines);
  // Selection markers sit beneath the labels, so NH, O and other atom labels stay readable.
  const markers = svgElement(doc, "g", { class: "b-atom-targets", "aria-hidden": "true" });
  const labels = svgElement(doc, "g", { class: "b-atoms", "aria-hidden": "true" });
  for (const shape of shapes) {
    if (shape.kind === "circle") {
      (shape.role === "atom-marker" ? markers : labels).append(svgElement(doc, "circle", { cx: shape.cx, cy: shape.cy, r: shape.r, "stroke-width": shape.strokeWidth, class: shape.className }));
    } else if (shape.kind === "text") {
      const text = svgElement(doc, "text", { x: shape.x, y: shape.y, "text-anchor": "middle", "dominant-baseline": "central", class: shape.className });
      text.textContent = shape.text;
      labels.append(text);
    }
  }
  if (atomChoice) svg.append(markers);
  svg.append(labels);
  if (atomChoice && startAtoms.size > 0) {
    const position = startLabelPosition(depiction, startAtoms, cuts, shapes);
    const tag = svgElement(doc, "text", { x: position.x, y: position.y, "text-anchor": "middle", "dominant-baseline": "central", class: "b-start-label" });
    tag.textContent = "Start here";
    svg.append(tag);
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
  const segments = hitSegments(depiction, inset, scale, atomChoice);
  bonds.forEach((bond, at) => {
    const segment = segments[at]!;
    const cut = cuts.has(bond.index);
    const kind = bond.order === 1 ? "single" : bond.order === 2 ? "double" : "triple";
    const hit = svgElement(doc, "line", {
      x1: segment.x1, y1: segment.y1, x2: segment.x2, y2: segment.y2,
      class: "b-bond-hit", "data-bond": bond.index, tabindex: 0, role: "button", "stroke-width": BOND_HIT_PX, "stroke-linecap": bondHitLineCap(atomChoice),
      "aria-pressed": String(cut),
      "aria-label": `${kind} bond ${depiction.atomLabels[bond.from]}–${depiction.atomLabels[bond.to]} (bond ${bond.index}), ${cut ? "cut" : "not cut"}`
    });
    hits.append(hit);
  });
  svg.append(hits);
  return { element: svg, editable: true };
}
