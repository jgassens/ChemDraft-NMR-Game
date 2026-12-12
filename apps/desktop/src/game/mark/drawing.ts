/**
 * Mark Elliott's free-draw editor: the drawing state, his tools (bonds 1-3 with click-to-cycle, benzene
 * ring template, C/O/N/Cl/Br/F atoms, erase, undo, clear), 30° angle snapping, 120° sprouting, and his
 * 2D skeletal renderer. Ported from free-draw-version.html; chemistry (implicit hydrogens, stereocentres,
 * diastereotopic CH2) is supplied by the caller from OpenChemLib and the ChemDraft predictor.
 */
import { BOND_LEN, type DrawAtom, type DrawBond } from "./molecule";

export const ATOM_COLORS: Readonly<Record<string, string>> = {
  C: "#0f172a",
  O: "#dc2626",
  N: "#2563eb",
  Cl: "#059669",
  Br: "#b45309",
  F: "#0d9488",
  I: "#7c3aed",
  S: "#ca8a04"
};

export type DrawTool = "bond-1" | "bond-2" | "bond-3" | "ring-6" | `atom-${string}` | "erase";

export interface Point {
  x: number;
  y: number;
}

/** What the renderer needs from the chemistry side, per graph atom. */
export interface DrawingChemistry {
  implicitH: readonly number[];
  chiralCenters: ReadonlySet<number>;
  diastereotopic: ReadonlySet<number>;
}

export class DrawingEditor {
  atoms: DrawAtom[] = [];
  bonds: DrawBond[] = [];
  undoStack: { atoms: DrawAtom[]; bonds: DrawBond[] }[] = [];
  activeTool: DrawTool = "bond-1";
  isDragging = false;
  dragStartAtomId: number | null = null;
  dragCurrentPos: Point | null = null;
  hoverAtomId: number | null = null;
  hoverBondId: number | null = null;

  constructor(private readonly onChange: () => void) {}

  reset(): void {
    this.atoms = [];
    this.bonds = [];
    this.undoStack = [];
    this.isDragging = false;
    this.dragStartAtomId = null;
    this.dragCurrentPos = null;
  }

  pushUndoState(): void {
    this.undoStack.push({ atoms: this.atoms.map(a => ({ ...a })), bonds: this.bonds.map(b => ({ ...b })) });
    if (this.undoStack.length > 40) this.undoStack.shift();
  }

  undo(): void {
    const previous = this.undoStack.pop();
    if (!previous) return;
    this.atoms = previous.atoms;
    this.bonds = previous.bonds;
    this.onChange();
  }

  clear(): void {
    if (this.atoms.length === 0) return;
    this.pushUndoState();
    this.atoms = [];
    this.bonds = [];
    this.onChange();
  }

  findAtomAt(x: number, y: number, radius = 15): DrawAtom | null {
    for (let i = this.atoms.length - 1; i >= 0; i--) {
      if (Math.hypot(this.atoms[i].x - x, this.atoms[i].y - y) <= radius) return this.atoms[i];
    }
    return null;
  }

  findBondAt(x: number, y: number, threshold = 9): DrawBond | null {
    for (const b of this.bonds) {
      const a1 = this.atoms[b.a1];
      const a2 = this.atoms[b.a2];
      if (!a1 || !a2) continue;
      const dx = a2.x - a1.x;
      const dy = a2.y - a1.y;
      const lenSq = dx * dx + dy * dy;
      if (lenSq === 0) continue;
      const t = Math.max(0, Math.min(1, ((x - a1.x) * dx + (y - a1.y) * dy) / lenSq));
      if (Math.hypot(x - (a1.x + t * dx), y - (a1.y + t * dy)) <= threshold) return b;
    }
    return null;
  }

  /** His 120° staggered sprout position from an existing atom. */
  computeNextSproutCoords(atomIdx: number): Point {
    const origin = this.atoms[atomIdx];
    const neighbors = this.bonds
      .filter(b => b.a1 === atomIdx || b.a2 === atomIdx)
      .map(b => this.atoms[b.a1 === atomIdx ? b.a2 : b.a1]);
    if (neighbors.length === 0) {
      return { x: origin.x + BOND_LEN * Math.cos(-Math.PI / 6), y: origin.y + BOND_LEN * Math.sin(-Math.PI / 6) };
    }
    if (neighbors.length === 1) {
      const incAngle = Math.atan2(neighbors[0].y - origin.y, neighbors[0].x - origin.x);
      const cand1 = incAngle + (2 * Math.PI) / 3;
      const cand2 = incAngle - (2 * Math.PI) / 3;
      const chosen = Math.sin(cand1) < Math.sin(cand2) ? cand1 : cand2;
      return { x: origin.x + BOND_LEN * Math.cos(chosen), y: origin.y + BOND_LEN * Math.sin(chosen) };
    }
    const angles = neighbors.map(nb => Math.atan2(nb.y - origin.y, nb.x - origin.x)).sort((a, b) => a - b);
    let bestGap = -1;
    let bestAngle = 0;
    for (let i = 0; i < angles.length; i++) {
      const a1 = angles[i];
      const a2 = i + 1 < angles.length ? angles[i + 1] : angles[0] + Math.PI * 2;
      const gap = a2 - a1;
      if (gap > bestGap) {
        bestGap = gap;
        bestAngle = a1 + gap / 2;
      }
    }
    return { x: origin.x + BOND_LEN * Math.cos(bestAngle), y: origin.y + BOND_LEN * Math.sin(bestAngle) };
  }

  addBenzeneRingAt(cx: number, cy: number): void {
    this.pushUndoState();
    const startIdx = this.atoms.length;
    const r = 38;
    for (let k = 0; k < 6; k++) {
      const angle = (k * Math.PI) / 3 - Math.PI / 2;
      this.atoms.push({ id: startIdx + k, element: "C", x: cx + r * Math.cos(angle), y: cy + r * Math.sin(angle) });
    }
    for (let k = 0; k < 6; k++) {
      this.bonds.push({ id: this.bonds.length, a1: startIdx + k, a2: startIdx + ((k + 1) % 6), order: k % 2 === 0 ? 2 : 1 });
    }
    this.onChange();
  }

  deleteAtom(atomId: number): void {
    const idx = this.atoms.findIndex(a => a.id === atomId);
    if (idx === -1) return;
    this.atoms.splice(idx, 1);
    this.bonds = this.bonds
      .filter(b => b.a1 !== idx && b.a2 !== idx)
      .map((b, newId) => ({ id: newId, a1: b.a1 > idx ? b.a1 - 1 : b.a1, a2: b.a2 > idx ? b.a2 - 1 : b.a2, order: b.order }));
    this.atoms.forEach((a, i) => (a.id = i));
  }

  private bondToolOrder(): number {
    return parseInt(this.activeTool.split("-")[1], 10) || 1;
  }

  pointerDown(pos: Point): void {
    const hitAtom = this.findAtomAt(pos.x, pos.y);
    const hitBond = hitAtom ? null : this.findBondAt(pos.x, pos.y);
    const tool = this.activeTool;

    if (tool === "erase") {
      if (hitAtom) {
        this.pushUndoState();
        this.deleteAtom(hitAtom.id);
        this.onChange();
      } else if (hitBond) {
        this.pushUndoState();
        this.bonds = this.bonds.filter(b => b.id !== hitBond.id).map((b, idx) => ({ ...b, id: idx }));
        this.onChange();
      }
      return;
    }
    if (tool === "ring-6") {
      this.addBenzeneRingAt(pos.x, pos.y);
      return;
    }
    if (tool.startsWith("atom-")) {
      const element = tool.split("-")[1];
      this.pushUndoState();
      if (hitAtom) hitAtom.element = element;
      else this.atoms.push({ id: this.atoms.length, element, x: pos.x, y: pos.y });
      this.onChange();
      return;
    }

    const desiredOrder = this.bondToolOrder();
    if (hitBond) {
      this.pushUndoState();
      hitBond.order = hitBond.order === desiredOrder ? (hitBond.order % 3) + 1 : desiredOrder;
      this.onChange();
      return;
    }
    if (hitAtom) {
      this.isDragging = true;
      this.dragStartAtomId = hitAtom.id;
      this.dragCurrentPos = pos;
    } else {
      this.pushUndoState();
      const newAtom: DrawAtom = { id: this.atoms.length, element: "C", x: pos.x, y: pos.y };
      this.atoms.push(newAtom);
      this.isDragging = true;
      this.dragStartAtomId = newAtom.id;
      this.dragCurrentPos = pos;
      this.onChange();
    }
  }

  /** Hover and drag preview; returns nothing, the caller re-renders the canvas. */
  pointerMove(pos: Point): void {
    const hitAtom = this.findAtomAt(pos.x, pos.y);
    const hitBond = hitAtom ? null : this.findBondAt(pos.x, pos.y);
    this.hoverAtomId = hitAtom ? hitAtom.id : null;
    this.hoverBondId = hitBond ? hitBond.id : null;
    if (!this.isDragging || this.dragStartAtomId === null) return;
    if (hitAtom && hitAtom.id !== this.dragStartAtomId) {
      this.dragCurrentPos = { x: hitAtom.x, y: hitAtom.y };
      return;
    }
    const start = this.atoms[this.dragStartAtomId];
    const dx = pos.x - start.x;
    const dy = pos.y - start.y;
    if (Math.hypot(dx, dy) > 14) {
      const snapAngle = Math.round(Math.atan2(dy, dx) / (Math.PI / 6)) * (Math.PI / 6);
      this.dragCurrentPos = { x: start.x + BOND_LEN * Math.cos(snapAngle), y: start.y + BOND_LEN * Math.sin(snapAngle) };
    } else {
      this.dragCurrentPos = pos;
    }
  }

  pointerUp(): void {
    if (!this.isDragging || this.dragStartAtomId === null) return;
    const startAtom = this.atoms[this.dragStartAtomId];
    const desiredOrder = this.bondToolOrder();
    const end = this.dragCurrentPos;
    const dist = end ? Math.hypot(end.x - startAtom.x, end.y - startAtom.y) : 0;
    if (dist < 14 || !end) {
      this.pushUndoState();
      const next = this.computeNextSproutCoords(startAtom.id);
      const newIdx = this.atoms.length;
      this.atoms.push({ id: newIdx, element: "C", x: next.x, y: next.y });
      this.bonds.push({ id: this.bonds.length, a1: startAtom.id, a2: newIdx, order: desiredOrder });
    } else {
      const targetAtom = this.findAtomAt(end.x, end.y, 16);
      this.pushUndoState();
      if (targetAtom && targetAtom.id !== startAtom.id) {
        const existing = this.bonds.find(
          b => (b.a1 === startAtom.id && b.a2 === targetAtom.id) || (b.a1 === targetAtom.id && b.a2 === startAtom.id)
        );
        if (existing) existing.order = desiredOrder;
        else this.bonds.push({ id: this.bonds.length, a1: startAtom.id, a2: targetAtom.id, order: desiredOrder });
      } else {
        const newIdx = this.atoms.length;
        this.atoms.push({ id: newIdx, element: "C", x: end.x, y: end.y });
        this.bonds.push({ id: this.bonds.length, a1: startAtom.id, a2: newIdx, order: desiredOrder });
      }
    }
    this.isDragging = false;
    this.dragStartAtomId = null;
    this.dragCurrentPos = null;
    this.onChange();
  }
}

/** His renderDrawingCanvas: dotted grid, empty-state prompt, bonds, drag preview, atom labels. */
export function renderDrawingCanvas(
  canvas: HTMLCanvasElement, editor: DrawingEditor, chemistry: DrawingChemistry, spectrumPanelHeight: number
): void {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const dpr = window.devicePixelRatio || 1;
  const rect = canvas.getBoundingClientRect();
  if (rect.width === 0 || rect.height === 0) return;
  if (canvas.width !== Math.round(rect.width * dpr) || canvas.height !== Math.round(rect.height * dpr)) {
    canvas.width = Math.round(rect.width * dpr);
    canvas.height = Math.round(rect.height * dpr);
  }
  const { atoms, bonds, activeTool, hoverAtomId, hoverBondId } = editor;
  ctx.save();
  ctx.scale(dpr, dpr);
  ctx.clearRect(0, 0, rect.width, rect.height);

  const drawAreaHeight = rect.height - (spectrumPanelHeight + 16);
  ctx.fillStyle = "rgba(148, 163, 184, 0.22)";
  const gridStep = 28;
  for (let gx = gridStep; gx < rect.width; gx += gridStep) {
    for (let gy = gridStep; gy < drawAreaHeight; gy += gridStep) {
      ctx.beginPath();
      ctx.arc(gx, gy, 1, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  if (atoms.length === 0 && !editor.isDragging) {
    ctx.fillStyle = "#94a3b8";
    ctx.font = "500 14px 'Inter', sans-serif";
    ctx.textAlign = "center";
    ctx.fillText("Click or drag anywhere here to start sketching your structure", rect.width / 2, Math.max(120, drawAreaHeight * 0.48));
  }

  const degree = atoms.map(() => 0);
  for (const bond of bonds) {
    degree[bond.a1]++;
    degree[bond.a2]++;
  }

  for (const bond of bonds) {
    const a1 = atoms[bond.a1];
    const a2 = atoms[bond.a2];
    if (!a1 || !a2) continue;
    const isHovered = bond.id === hoverBondId;
    const dx = a2.x - a1.x;
    const dy = a2.y - a1.y;
    const len = Math.hypot(dx, dy) || 1;
    const nx = -dy / len;
    const ny = dx / len;
    if (isHovered) {
      ctx.beginPath();
      ctx.moveTo(a1.x, a1.y);
      ctx.lineTo(a2.x, a2.y);
      ctx.strokeStyle = activeTool === "erase" ? "rgba(244, 63, 94, 0.28)" : "rgba(37, 99, 235, 0.22)";
      ctx.lineWidth = 10;
      ctx.lineCap = "round";
      ctx.stroke();
    }
    ctx.strokeStyle = isHovered && activeTool === "erase" ? "#e11d48" : "#334155";
    ctx.lineWidth = 2.2;
    ctx.lineCap = "round";
    ctx.beginPath();
    if (bond.order === 1) {
      ctx.moveTo(a1.x, a1.y);
      ctx.lineTo(a2.x, a2.y);
    } else if (bond.order === 2) {
      const off = 3.2;
      ctx.moveTo(a1.x + nx * off, a1.y + ny * off);
      ctx.lineTo(a2.x + nx * off, a2.y + ny * off);
      ctx.moveTo(a1.x - nx * off, a1.y - ny * off);
      ctx.lineTo(a2.x - nx * off, a2.y - ny * off);
    } else if (bond.order === 3) {
      const off = 4.4;
      ctx.moveTo(a1.x, a1.y);
      ctx.lineTo(a2.x, a2.y);
      ctx.moveTo(a1.x + nx * off, a1.y + ny * off);
      ctx.lineTo(a2.x + nx * off, a2.y + ny * off);
      ctx.moveTo(a1.x - nx * off, a1.y - ny * off);
      ctx.lineTo(a2.x - nx * off, a2.y - ny * off);
    }
    ctx.stroke();
  }

  if (editor.isDragging && editor.dragStartAtomId !== null && editor.dragCurrentPos) {
    const startAtom = atoms[editor.dragStartAtomId];
    if (startAtom) {
      ctx.beginPath();
      ctx.moveTo(startAtom.x, startAtom.y);
      ctx.lineTo(editor.dragCurrentPos.x, editor.dragCurrentPos.y);
      ctx.strokeStyle = "#2563eb";
      ctx.lineWidth = 2.2;
      ctx.setLineDash([5, 4]);
      ctx.stroke();
      ctx.setLineDash([]);
    }
  }

  for (let i = 0; i < atoms.length; i++) {
    const atom = atoms[i];
    const isHovered = atom.id === hoverAtomId;
    const hCount = chemistry.implicitH[i] ?? 0;
    const isChiral = chemistry.chiralCenters.has(i);
    const isDiastereo = chemistry.diastereotopic.has(i);
    if (isChiral || isDiastereo) {
      ctx.beginPath();
      ctx.arc(atom.x, atom.y, 13, 0, Math.PI * 2);
      ctx.fillStyle = isChiral ? "rgba(245, 158, 11, 0.14)" : "rgba(147, 51, 234, 0.12)";
      ctx.fill();
    }
    if (isHovered) {
      ctx.beginPath();
      ctx.arc(atom.x, atom.y, 15, 0, Math.PI * 2);
      ctx.fillStyle = activeTool === "erase" ? "rgba(244, 63, 94, 0.22)" : "rgba(37, 99, 235, 0.16)";
      ctx.fill();
    }
    const showLabel = atom.element !== "C" || degree[i] === 0;
    if (showLabel) {
      const hStr = hCount > 0 ? `H${hCount > 1 ? hCount : ""}` : "";
      const charge = atom.charge ? `${Math.abs(atom.charge) > 1 ? Math.abs(atom.charge) : ""}${atom.charge > 0 ? "+" : "−"}` : "";
      const label = `${atom.element}${hStr}${charge}`;
      ctx.font = "700 14px 'Inter', sans-serif";
      const tw = ctx.measureText(label).width;
      ctx.beginPath();
      ctx.arc(atom.x, atom.y, Math.max(11, tw / 2 + 4), 0, Math.PI * 2);
      ctx.fillStyle = "#f8fafc";
      ctx.fill();
      ctx.fillStyle = ATOM_COLORS[atom.element] || "#0f172a";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(label, atom.x, atom.y + 0.5);
    } else if (isHovered) {
      ctx.beginPath();
      ctx.arc(atom.x, atom.y, 4.5, 0, Math.PI * 2);
      ctx.fillStyle = "#2563eb";
      ctx.fill();
    }
  }
  ctx.restore();
}
