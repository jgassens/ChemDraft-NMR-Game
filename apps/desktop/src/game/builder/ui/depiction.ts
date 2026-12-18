/**
 * A tile's structure: a cleaned 2D depiction of the played target (OpenChemLib's own coordinates) with cut
 * marks on the cut bonds, the Start here piece highlighted and labelled, and a tap target on every bond.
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

export const NOT_DRAWN = "Structure not drawn: the builder could not lay it out bond for bond.";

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

export interface TileDrawing {
  /** The SVG (drawn) or a paragraph with the reason and the cuts as text (declined). */
  element: Element;
  /** Whether cuts may be edited by tapping (only on a drawn structure). */
  editable: boolean;
}

/**
 * Draw a target's tile structure. `fragments` gives the cuts and the Start here piece (null for one card).
 * Every bond gets a focusable tap target (`data-bond`), labelled with its atoms and whether it is cut.
 */
export function drawTile(doc: Document, smiles: string, fragments: BuilderFragments, name: string): TileDrawing {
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
  const svg = svgElement(doc, "svg", {
    viewBox: `0 0 ${width.toFixed(1)} ${height.toFixed(1)}`, width: width.toFixed(1), height: height.toFixed(1),
    role: "group", "aria-label": `Structure of ${name || "this problem"}; tap a single bond to cut or join it`, class: "b-structure"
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
      const mx = (a.x + b.x) / 2;
      const my = (a.y + b.y) / 2;
      lines.append(svgElement(doc, "line", { x1: mx + nx * 9 - dx / length * 3, y1: my + ny * 9 - dy / length * 3, x2: mx - nx * 9 + dx / length * 3, y2: my - ny * 9 + dy / length * 3, class: "b-cut-mark" }));
    }
  }
  svg.append(lines);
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
    const members = [...startAtoms].map(atom => atoms[atom]!);
    const cx = members.reduce((sum, atom) => sum + atom.x, 0) / members.length;
    const top = Math.min(...members.map(atom => atom.y));
    const tag = svgElement(doc, "text", { x: Math.min(Math.max(cx, 34), width - 34), y: Math.max(top - 14, 10), "text-anchor": "middle", class: "b-start-label" });
    tag.textContent = "Start here";
    svg.append(tag);
  }
  // Tap targets, over everything: the middle of each bond, at least BOND_HIT_PX across on screen.
  const hits = svgElement(doc, "g", { class: "b-hits" });
  for (const bond of bonds) {
    const a = atoms[bond.from]!;
    const b = atoms[bond.to]!;
    const inset = 0.16;
    const cut = cuts.has(bond.index);
    const kind = bond.order === 1 ? "single" : bond.order === 2 ? "double" : "triple";
    const hit = svgElement(doc, "line", {
      x1: a.x + (b.x - a.x) * inset, y1: a.y + (b.y - a.y) * inset, x2: b.x - (b.x - a.x) * inset, y2: b.y - (b.y - a.y) * inset,
      class: "b-bond-hit", "data-bond": bond.index, tabindex: 0, role: "button", "stroke-width": BOND_HIT_PX,
      "aria-pressed": String(cut),
      "aria-label": `${kind} bond ${depiction.atomLabels[bond.from]}–${depiction.atomLabels[bond.to]} (bond ${bond.index}), ${cut ? "cut" : "not cut"}`
    });
    hits.append(hit);
  }
  svg.append(hits);
  return { element: svg, editable: true };
}
