/**
 * Mark Elliott's assigned-structure card on the solved spectrum (v17.7 drawAssignedStructureOnSpectrum):
 * a glass card in the upper track with "✓ <name> — ¹H Peak Assignments", his hover hint, a legend of the
 * assigned peaks on the right, and the answer molecule with a colour-coded pill (Ha, Hb, ...) beside each
 * atom whose protons a peak was assigned to, pointing away from its bonds. His geometry, fonts and colours.
 *
 * The molecule is ChemDraft's depiction of the answer (targetDepiction.ts) drawn by export-engine
 * (moleculeLayer.ts), and the pills are the predictor's assignments (targetAssignments.ts); his own
 * drawing and assignment code are not used. A target ChemDraft cannot depict faithfully shows a note in
 * its place, and so does a card whose letters could not be verified. It is laid out here
 * (structureCardLayout, pure) and shown as SVG and HTML over the spectrum canvas, in the canvas's own CSS
 * pixel coordinates, fading in with his expansion.
 *
 * Differences from his card, so it never misleads or covers the spectrum: it ends 4 px above the divider
 * (his kept at least 108 px tall and so covered the spectrum on a short canvas) and is not shown when less
 * than MIN_CARD_H fits there; the legend shows only the lines that fit; pills are measured with the
 * canvas's own font metrics and moved apart when two would overlap (with a leader line to their atom);
 * and a pill of several peaks (Ha/Hb) has one hover region per peak. With the ¹³C toggle (nucleus.ts) the
 * card reads "¹³C Peak Assignments" and its pills (Ca, Cb, ...) sit beside the carbon atoms the peaks belong to.
 */
import { applyPatch, type ChemDraftDocument, type MoleculeObject } from "@chemdraft/chem-core";
import { moleculeLayoutLabelBoxes } from "@chemdraft/layout-engine";
import { atomAssignments, legendLine, type PeakAssignment } from "./assignments";
import { moleculeSvg } from "./moleculeLayer";
import type { MarkMultiplet } from "./multiplets";
import { nucleusLabel, type Nucleus } from "./nucleus";
import { monoWidth, type Box } from "./spectrumRenderer";
import type { TargetDepiction, TargetDepictionDeclined } from "./targetDepiction";

/** His local bond length (computeLocalLayout), which his scale of at most 1.05 is applied to. */
const MARK_BOND_PX = 46;
const LEGEND_LINES = 6;
const LEGEND_STEP = 14.5;
/** The smallest card shown, CSS px: below it there is no room above the divider, and nothing is shown. */
export const MIN_CARD_H = 64;
export const BADGE_FONT = "700 9.5px 'JetBrains Mono', monospace";
export const NOTE_FONT = "500 9.5px 'Inter', sans-serif";
/** The card's title line ("✓ <name> — ¹H Peak Assignments"), as render draws it. */
export const TITLE_FONT = "700 10px 'Inter', sans-serif";
const BADGE_H = 14;
const BADGE_GAP = 2;
/** The room a pill keeps from an atom label, and its ordinary placement radius before a leader line is needed, CSS px. */
const LABEL_GAP = 1;
const LABEL_PUSH_MAX = 40;
/** Atom label sizes tried, largest first, until no two labels overlap (a page-unit gap between them). */
const LABEL_SCALES = [1, 0.92, 0.85, 0.78, 0.7, 0.62, 0.55];
const LABEL_PAGE_GAP = 0.5;

/** Text width in a CSS font; the default guesses (monospace 0.6 em, Inter 0.55 em) where no canvas measures. */
export type TextMeasure = (text: string, font: string) => number;
export const guessWidth: TextMeasure = (text, font) => (font.includes("Mono") ? monoWidth(text, 9.5) : [...text].length * 9.5 * 0.55);

export interface StructureCardInput {
  /** The spectrum canvas, CSS px. */
  width: number;
  height: number;
  /** The divider between the tracks (spectrumGeometry). */
  midY: number;
  padLeft: number;
  padRight: number;
  name: string;
  /** The nucleus of the multiplets (the card's title and hint); absent means ¹H. */
  nucleus?: Nucleus;
  depiction: TargetDepiction | TargetDepictionDeclined;
  multiplets: readonly MarkMultiplet[];
  assignments: readonly (PeakAssignment | null)[];
  /** Why no peak has a letter (targetAssignments), shown on the card, or null. */
  note?: string | null;
  /** Use touch wording when the device's primary pointer is coarse. */
  coarsePointer?: boolean;
  hovered: number | null;
  measure?: TextMeasure;
}

export interface CardBadge {
  /** Depiction atom index (the target's). */
  atom: number;
  text: string;
  color: string;
  /** The multiplets of the pill, in its text's order. */
  multiplets: number[];
  /** Centre and size. */
  x: number;
  y: number;
  w: number;
  h: number;
  /** The atom's point: a pill moved beyond its ordinary placement radius has a leader line to it. */
  anchor: { x: number; y: number };
  moved: boolean;
  highlighted: boolean;
}

export interface StructureCardLayout {
  card: Box;
  title: string;
  /** His hover hint, or the note saying why the structure or its letters are not shown. */
  subtitle: string[];
  legend: { text: string; color: string; x: number; y: number; highlighted: boolean; multiplet: number }[];
  /**
   * Where the molecule is drawn: its box, the zoom (CSS px per page unit) and the page point at the box's corner,
   * and the document to draw (the depiction's, with its atom labels shrunk by `labelScale` when at full size two
   * would run into each other). `labels` are the drawn atom labels' boxes, CSS px.
   */
  molecule: { box: Box; zoom: number; origin: { x: number; y: number }; document: ChemDraftDocument; labelScale: number; labels: Box[] } | null;
  badges: CardBadge[];
  /** His assignedAtomHitTargets: each badge's box grown by 3 px, split into one region per multiplet. */
  hitTargets: { multiplet: number; box: Box }[];
}

const HINT = "Hover a proton label or peak to highlight";
const CARBON_HINT = "Hover a carbon label or peak to highlight";
const TOUCH_HINT = "Tap a proton label or peak to highlight";
const TOUCH_CARBON_HINT = "Tap a carbon label or peak to highlight";

/** Words of `text` in lines no wider than `width`. */
function wrap(text: string, width: number, measure: TextMeasure): string[] {
  const lines: string[] = [];
  let line = "";
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const next = line ? `${line} ${word}` : word;
    if (line && measure(next, NOTE_FONT) > width) {
      lines.push(line);
      line = word;
    } else {
      line = next;
    }
  }
  if (line) lines.push(line);
  return lines;
}

const overlaps = (a: Box, b: Box, gap: number) => a.x < b.x + b.w + gap && b.x < a.x + a.w + gap && a.y < b.y + b.h + gap && b.y < a.y + a.h + gap;
const badgeBox = (badge: { x: number; y: number; w: number; h: number }): Box => ({ x: badge.x - badge.w / 2, y: badge.y - badge.h / 2, w: badge.w, h: badge.h });

function segmentIntersectsBox(a: { x: number; y: number }, b: { x: number; y: number }, box: Box, gap: number): boolean {
  let enter = 0;
  let leave = 1;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  for (const [start, delta, min, max] of [
    [a.x, dx, box.x - gap, box.x + box.w + gap],
    [a.y, dy, box.y - gap, box.y + box.h + gap]
  ]) {
    if (Math.abs(delta) < 1e-9) {
      if (start < min || start > max) return false;
      continue;
    }
    const first = (min - start) / delta;
    const second = (max - start) / delta;
    enter = Math.max(enter, Math.min(first, second));
    leave = Math.min(leave, Math.max(first, second));
    if (enter > leave) return false;
  }
  return true;
}

interface CardMolecule {
  document: ChemDraftDocument;
  molecule: MoleculeObject;
  labelScale: number;
}

const overlapCount = (boxes: readonly Box[]) => {
  let count = 0;
  for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) if (overlaps(boxes[i], boxes[j], LABEL_PAGE_GAP)) count++;
  return count;
};
/** The boxes ChemDraft's layout gives the molecule's atom labels (page units). Zoom scales labels and bonds alike. */
const labelBoxes = (molecule: MoleculeObject): Box[] =>
  moleculeLayoutLabelBoxes(molecule).map(box => ({ x: box.x, y: box.y, w: box.width, h: box.height }));

const cardMolecules = new WeakMap<TargetDepiction, CardMolecule>();

/**
 * The depiction as the card draws it. At the card's scale (a zoom of about 2) a bond between two wide labels
 * can be shorter than they are, and zooming scales labels and bonds alike, so any overlaps are resolved by
 * drawing the labels smaller, at the largest of LABEL_SCALES where none overlap (or, if none, the one with
 * fewest overlaps, never worse than full size).
 */
function cardMolecule(depiction: TargetDepiction): CardMolecule {
  let entry = cardMolecules.get(depiction);
  if (entry) return entry;
  const base = depiction.molecule;
  const molecule = base;
  const document = depiction.document;
  const size = typeof base.style.atomLabelFontSizePx === "number" ? base.style.atomLabelFontSizePx : 15;
  entry = { document, molecule, labelScale: 1 };
  let fewest = overlapCount(labelBoxes(molecule));
  for (const scale of LABEL_SCALES.slice(1)) {
    if (fewest === 0) break;
    const style = { ...base.style, atomLabelFontSizePx: size * scale };
    const scaled = { ...molecule, style };
    const count = overlapCount(labelBoxes(scaled));
    if (count < fewest) {
      fewest = count;
      entry = { document: applyPatch(document, { op: "updateObject", objectId: base.id, changes: { style } }), molecule: scaled, labelScale: scale };
    }
  }
  cardMolecules.set(depiction, entry);
  return entry;
}

/**
 * The card, or null when it does not fit above the divider (less than MIN_CARD_H). Pure.
 */
export function structureCardLayout(input: StructureCardInput): StructureCardLayout | null {
  const { width, midY, padLeft, padRight, depiction, multiplets, assignments, hovered } = input;
  const measure = input.measure ?? guessWidth;
  const card = { x: 0, y: 6, w: Math.min(width - padLeft - padRight, Math.max(420, width * 0.68)), h: midY - 10 };
  if (card.h < MIN_CARD_H || card.w < 160) return null;
  card.x = (width - card.w) / 2;
  const assigned = assignments.filter((assignment): assignment is PeakAssignment => assignment !== null);
  const legendX = card.x + card.w - 145;
  const legendLines = Math.max(0, Math.min(LEGEND_LINES, Math.floor((card.h - 12) / LEGEND_STEP)));
  const legend = card.w >= 380 ? assigned.slice(0, legendLines).map((assignment, line) => ({
    text: legendLine(assignment, multiplets[assignment.multiplet]), color: assignment.color,
    x: legendX, y: card.y + 9 + line * LEGEND_STEP, highlighted: hovered === assignment.multiplet, multiplet: assignment.multiplet
  })) : [];
  const textRight = (legend.length > 0 ? legendX - 8 : card.x + card.w - 12);
  const declined = depiction.status === "declined";
  const note = declined ? depiction.reason : input.note ?? null;
  const subtitle = note ? wrap(note, textRight - card.x - 12, measure) : [input.coarsePointer
    ? input.nucleus === "13C" ? TOUCH_CARBON_HINT : TOUCH_HINT
    : input.nucleus === "13C" ? CARBON_HINT : HINT];
  const title = `✓ ${input.name} — ${nucleusLabel(input.nucleus ?? "1H")} Peak Assignments`;
  // The title and the hint (or note) lines: no pill is placed over them.
  const textBoxes = [{ x: card.x + 12, y: card.y + 8, w: measure(title, TITLE_FONT), h: 12 }, ...subtitle.map((line, index) => ({
    x: card.x + 12, y: card.y + 21 + index * 12, w: measure(line, NOTE_FONT), h: 12
  }))];
  const layout: StructureCardLayout = { card, title, subtitle, legend, molecule: null, badges: [], hitTargets: [] };
  if (declined || depiction.molecule.atoms.length === 0) return layout;

  const { molecule, document, labelScale } = cardMolecule(depiction);
  const bondLength = typeof molecule.style.bondLengthPx === "number" && molecule.style.bondLengthPx > 0 ? molecule.style.bondLengthPx : 22;
  const local = MARK_BOND_PX / bondLength;
  const pageLabels = labelBoxes(molecule);
  const xs = [...molecule.atoms.map(atom => atom.x), ...pageLabels.flatMap(label => [label.x, label.x + label.w])];
  const ys = [...molecule.atoms.map(atom => atom.y), ...pageLabels.flatMap(label => [label.y, label.y + label.h])];
  const [minX, maxX, minY, maxY] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const rawW = Math.max(40, (maxX - minX) * local);
  const rawH = Math.max(30, (maxY - minY) * local);
  const top = card.y + 20 + subtitle.length * 12;
  const box = { x: card.x + 24, y: top, w: textRight - card.x - 24, h: card.y + card.h - 6 - top };
  if (box.w < 40 || box.h < 24) return layout;
  const scale = Math.min(1.05, Math.min(box.w / (rawW + 44), box.h / (rawH + 34)));
  const zoom = local * scale;
  const midLx = (minX + maxX) / 2;
  const midLy = (minY + maxY) / 2;
  const origin = { x: midLx - box.w / 2 / zoom, y: midLy - box.h / 2 / zoom };
  const toPx = (atom: { x: number; y: number }) => ({ x: box.x + (atom.x - origin.x) * zoom, y: box.y + (atom.y - origin.y) * zoom });
  const drawnLabels = labelBoxes(molecule).map(label => ({ x: box.x + (label.x - origin.x) * zoom, y: box.y + (label.y - origin.y) * zoom, w: label.w * zoom, h: label.h * zoom }));
  layout.molecule = { box, zoom, origin, document, labelScale, labels: drawnLabels };

  const neighbours = new Map<string, string[]>();
  for (const bond of molecule.bonds) {
    neighbours.set(bond.fromAtomId, [...(neighbours.get(bond.fromAtomId) ?? []), bond.toAtomId]);
    neighbours.set(bond.toAtomId, [...(neighbours.get(bond.toAtomId) ?? []), bond.fromAtomId]);
  }
  const byId = new Map(molecule.atoms.map(atom => [atom.id, atom]));
  const bondSegments = molecule.bonds.map(bond => ({ a: toPx(byId.get(bond.fromAtomId)!), b: toPx(byId.get(bond.toAtomId)!) }));
  const placed: Box[] = [];
  for (const [atomIndex, assigns] of [...atomAssignments(assignments)].sort((a, b) => a[0] - b[0])) {
    const atom = molecule.atoms[atomIndex];
    if (!atom) continue;
    const point = toPx(atom);
    // Away from the bonded neighbours, so the pill does not sit on a bond (straight up for a lone atom).
    let vx = 0;
    let vy = 0;
    for (const id of neighbours.get(atom.id) ?? []) {
      const other = toPx(byId.get(id)!);
      vx += point.x - other.x;
      vy += point.y - other.y;
    }
    const length = Math.hypot(vx, vy);
    if (length < 0.01) {
      vx = 0;
      vy = -1;
    } else {
      vx /= length;
      vy /= length;
    }
    const labelShown = atom.element !== "C" || atom.labelVisible === true;
    const distance = labelShown ? 18 : 15;
    const labels = assigns.map(assignment => assignment.label);
    const text = labels.join("/");
    const textW = measure(text, BADGE_FONT);
    const w = textW + 8;
    const h = BADGE_H;
    // His place, then (only if it would overlap a pill already placed) the nearest free place on rings
    // around it, so no two pills overlap.
    const at = (d: number) => ({ x: point.x + vx * d, y: point.y + vy * d });
    // Out along that direction, far enough that the pill covers no atom label (the atom's own, CH3 or H3C,
    // is wider than the 15 or 18 px his fixed distance allows for).
    const hitsLabel = (px: number, py: number) => drawnLabels.some(label => overlaps(badgeBox({ x: px, y: py, w, h }), label, LABEL_GAP));
    const hitsBond = (px: number, py: number) => bondSegments.some(segment => segmentIntersectsBox(segment.a, segment.b, badgeBox({ x: px, y: py, w, h }), BADGE_GAP));
    let { x, y } = at(distance);
    const terminalCarbonLabel = labelShown && atom.element === "C" && (neighbours.get(atom.id)?.length ?? 0) === 1;
    if (!terminalCarbonLabel) {
      for (let d = distance; hitsLabel(x, y) && d < distance + LABEL_PUSH_MAX;) {
        d += 1;
        ({ x, y } = at(d));
      }
      if (hitsLabel(x, y)) ({ x, y } = at(distance));
    }
    // His place, then (only if it would overlap a pill already placed, a bond, or no free place was found along
    // the direction) the nearest free place on rings around it, so no two pills overlap and none covers a label.
    const blocked = (px: number, py: number) => hitsLabel(px, py) || hitsBond(px, py) ||
      textBoxes.some(other => overlaps(badgeBox({ x: px, y: py, w, h }), other, BADGE_GAP)) ||
      placed.some(other => overlaps(badgeBox({ x: px, y: py, w, h }), other, BADGE_GAP));
    let moved = false;
    if (terminalCarbonLabel && blocked(x, y)) {
      const direction = Math.atan2(vy, vx);
      for (let step = 1; step <= 72; step++) {
        const angle = direction + (step % 2 === 0 ? 1 : -1) * Math.ceil(step / 2) * (2 * Math.PI / 72);
        const cx = point.x + Math.cos(angle) * distance;
        const cy = point.y + Math.sin(angle) * distance;
        if (!blocked(cx, cy)) {
          x = cx;
          y = cy;
          moved = true;
          break;
        }
      }
    }
    if (terminalCarbonLabel && hitsLabel(x, y)) {
      const direction = Math.atan2(vy, vx);
      let bestDistance = Infinity;
      for (let step = 0; step < 72; step++) {
        const angle = direction + step * (2 * Math.PI / 72);
        for (let d = distance + 1; d <= distance + LABEL_PUSH_MAX; d++) {
          const cx = point.x + Math.cos(angle) * d;
          const cy = point.y + Math.sin(angle) * d;
          if (!hitsLabel(cx, cy)) {
            if (d < bestDistance && !blocked(cx, cy)) {
              x = cx;
              y = cy;
              bestDistance = d;
            }
            break;
          }
        }
      }
      if (bestDistance < Infinity) moved = true;
      else ({ x, y } = at(distance));
    }
    if (blocked(x, y)) {
      const startX = x;
      const startY = y;
      search: for (let radius = 3; ; radius += 3) {
        const steps = Math.max(12, Math.round(radius));
        for (let step = 0; step < steps; step++) {
          const angle = Math.atan2(vy, vx) + (step % 2 === 0 ? 1 : -1) * Math.ceil(step / 2) * (2 * Math.PI / steps);
          const cx = startX + Math.cos(angle) * radius;
          const cy = startY + Math.sin(angle) * radius;
          if (!blocked(cx, cy)) {
            x = cx;
            y = cy;
            moved = true;
            break search;
          }
        }
      }
    }
    placed.push(badgeBox({ x, y, w, h }));
    const multipletIds = assigns.map(assignment => assignment.multiplet);
    layout.badges.push({
      atom: atomIndex, text, color: assigns[0].color, multiplets: multipletIds, x, y, w, h, anchor: point, moved,
      highlighted: hovered !== null && multipletIds.includes(hovered)
    });
    // One hover region per peak of the pill: its label, split at the middle of each "/".
    const textLeft = x - textW / 2;
    let start = x - w / 2 - 3;
    for (let k = 0; k < labels.length; k++) {
      const end = k === labels.length - 1
        ? x + w / 2 + 3
        : textLeft + measure(labels.slice(0, k + 1).join("/"), BADGE_FONT) + measure("/", BADGE_FONT) / 2;
      layout.hitTargets.push({ multiplet: multipletIds[k], box: { x: start, y: y - h / 2 - 3, w: end - start, h: h + 6 } });
      start = end;
    }
  }
  return layout;
}

const escapeXml = (text: string) => text.replace(/[&<>"']/g, ch => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]!);
const n = (value: number) => Number(value.toFixed(2)).toString();

/** Shows the card over the spectrum canvas (the host covers the canvas exactly). */
export class StructureCard {
  private moleculeKey = "";
  private backHtml = "";
  private frontHtml = "";
  private readonly back: HTMLElement;
  private readonly moleculeHost: HTMLElement;
  private readonly front: HTMLElement;
  /** The badges' hit regions as last shown (empty while hidden). */
  hitTargets: StructureCardLayout["hitTargets"] = [];

  constructor(readonly host: HTMLElement) {
    const doc = host.ownerDocument;
    this.back = doc.createElement("div");
    this.moleculeHost = doc.createElement("div");
    this.front = doc.createElement("div");
    this.moleculeHost.className = "absolute";
    this.moleculeHost.dataset.role = "answer-molecule";
    this.back.className = "absolute inset-0";
    this.front.className = "absolute inset-0";
    host.replaceChildren(this.back, this.moleculeHost, this.front);
  }

  hide(): void {
    if (!this.host.classList.contains("hidden")) this.host.classList.add("hidden");
    if (this.host.style.opacity !== "0") this.host.style.opacity = "0";
    this.hitTargets = [];
  }

  /** Show the card (or hide it when it does not fit, structureCardLayout). */
  show(input: StructureCardInput, alpha: number): StructureCardLayout | null {
    const layout = structureCardLayout(input);
    if (!layout) {
      this.hide();
      return null;
    }
    const { card } = layout;
    this.host.classList.remove("hidden");
    this.host.style.opacity = n(Math.max(0, Math.min(1, alpha)));
    const svg = (content: string) =>
      `<svg xmlns="http://www.w3.org/2000/svg" width="${n(input.width)}" height="${n(input.height)}" viewBox="0 0 ${n(input.width)} ${n(input.height)}" aria-hidden="true">${content}</svg>`;
    const legend = layout.legend.map(line => (line.highlighted
      ? `<rect x="${n(line.x - 4)}" y="${n(line.y - 2)}" width="138" height="13" rx="4" fill="${line.color}"/>`
      : "") +
      `<text x="${n(line.x)}" y="${n(line.y)}" dominant-baseline="hanging" font-family="'JetBrains Mono', monospace" font-size="9.5" font-weight="600" fill="${line.highlighted ? "#ffffff" : line.color}" data-multiplet="${line.multiplet}">${escapeXml(line.text)}</text>`).join("");
    const subtitle = layout.subtitle.map((line, index) =>
      `<text x="${n(card.x + 12)}" y="${n(card.y + 21 + index * 12)}" dominant-baseline="hanging" font-family="'Inter', sans-serif" font-size="9.5" font-weight="500" fill="#64748b" data-role="card-subtitle">${escapeXml(line)}</text>`).join("");
    const back = svg(
      `<rect x="${n(card.x)}" y="${n(card.y)}" width="${n(card.w)}" height="${n(card.h)}" rx="12" fill="rgba(255, 255, 255, 0.94)" stroke="#a7f3d0" stroke-width="1.4"/>` +
      `<text x="${n(card.x + 12)}" y="${n(card.y + 8)}" dominant-baseline="hanging" font-family="'Inter', sans-serif" font-size="10" font-weight="700" fill="#047857">${escapeXml(layout.title)}</text>` +
      subtitle + legend
    );
    // His animation repaints every frame: the DOM is only rewritten when what it shows changes.
    if (back !== this.backHtml) {
      this.backHtml = back;
      this.back.innerHTML = back;
    }
    const placed = layout.molecule;
    if (placed && input.depiction.status === "ready") {
      const { box, zoom, origin, document } = placed;
      // Keyed by the target itself: another target's drawing is never reused, whatever ids its document has.
      const key = `${input.depiction.smiles}|${placed.labelScale}|${n(box.w)}|${n(box.h)}|${n(zoom)}|${n(origin.x)}|${n(origin.y)}`;
      Object.assign(this.moleculeHost.style, { left: `${n(box.x)}px`, top: `${n(box.y)}px`, width: `${n(box.w)}px`, height: `${n(box.h)}px` });
      if (key !== this.moleculeKey) {
        this.moleculeKey = key;
        this.moleculeHost.innerHTML = moleculeSvg(document, box.w, box.h, { zoom, origin });
        this.moleculeHost.dataset.smiles = input.depiction.smiles;
      }
    } else if (this.moleculeKey !== "") {
      this.moleculeKey = "";
      this.moleculeHost.innerHTML = "";
      delete this.moleculeHost.dataset.smiles;
    }
    const front = svg(layout.badges.map(badge => {
      const x = badge.x - badge.w / 2;
      const y = badge.y - badge.h / 2;
      const leader = badge.moved
        ? `<line x1="${n(badge.anchor.x)}" y1="${n(badge.anchor.y)}" x2="${n(badge.x)}" y2="${n(badge.y)}" stroke="${badge.color}" stroke-width="0.8" stroke-dasharray="2 2" opacity="0.6"/>`
        : "";
      return `<g data-atom="${badge.atom}" data-multiplets="${badge.multiplets.join(" ")}">${badge.highlighted ? `<circle cx="${n(badge.anchor.x)}" cy="${n(badge.anchor.y)}" r="8" fill="${badge.color}" fill-opacity="0.25" stroke="${badge.color}"/>` : ""}${leader}` +
        `<rect x="${n(x)}" y="${n(y)}" width="${n(badge.w)}" height="${n(badge.h)}" rx="5" fill="${badge.highlighted ? badge.color : "#ffffff"}" stroke="${badge.color}" stroke-width="${badge.highlighted ? 2 : 1.4}"/>` +
        `<text x="${n(badge.x)}" y="${n(badge.y + 0.5)}" text-anchor="middle" dominant-baseline="central" font-family="'JetBrains Mono', monospace" font-size="9.5" font-weight="700" fill="${badge.highlighted ? "#ffffff" : badge.color}">${escapeXml(badge.text)}</text></g>`;
    }).join(""));
    if (front !== this.frontHtml) {
      this.frontHtml = front;
      this.front.innerHTML = front;
    }
    this.hitTargets = layout.hitTargets;
    return layout;
  }
}
