/**
 * Draw mode: Mark Elliott's tools (bonds 1-3 with click-to-cycle, benzene ring, C/O/N/Cl/Br/F atoms,
 * erase, undo, clear) and his press/drag/release gestures, editing a ChemDraft document with ChemDraft's
 * own operations (documentWorkflow.ts), so bonds and atoms land where ChemDraft's bond tool puts them:
 *
 * - press and release on an atom: the bond tool's click, which sprouts a bond at ChemDraft's chain angle;
 * - drag from an atom: the bond tool's drag, with its snap onto an existing atom (onto another atom it bonds
 *   the two, merging molecules; onto an atom already bonded to it, that bond takes the tool's order, his rule);
 * - click on empty canvas: ChemDraft's new bond; drag from empty canvas: a new atom and a bond off it;
 * - click on a bond: its order becomes the tool's, or cycles 1→2→3→1 when it already is (his rule);
 * - atom tool: ChemDraft's element change on an atom, or a new lone atom; ring tool: ChemDraft's benzene
 *   template; erase: ChemDraft's delete of the atom under the pointer, or of the bond alone (his eraser
 *   leaves both of a bond's atoms, where ChemDraft's would take a terminal atom with it).
 *
 * Undo and Clear end a gesture in progress (it would point at a drawing that is gone) and always repaint.
 *
 * Pointer positions are canvas pixels; the document is in page units (DRAWING_ZOOM apart).
 */
import { applyPatch, type ChemDraftDocument, type MoleculeObject } from "@chemdraft/chem-core";
import {
  applyNativeAtomElementTarget, applyNativeMoleculeBondOrderValueTarget, applyNativeMoleculeDeleteTarget,
  applyNativeTemplateToolAtPoint, findNativeMoleculeDeleteHit, insertNativeSingleBondMolecule, nativeFreeformSingleBondToolAtPoint,
  nativeSingleBondToolAtPoint, refreshNativeSingleBondGraph, selectDocumentObject, type NativeBondOrderValue, type NativeMoleculeDeleteTarget
} from "../../documentWorkflow";
import { DRAWING_ZOOM, documentBondLength, emptyGameDocument, nativeMolecule, pageMolecules, toCanvas, toPage, type Point } from "./molecule";

export type DrawTool = "bond-1" | "bond-2" | "bond-3" | "ring-6" | `atom-${string}` | "erase";

const ORDERS: readonly NativeBondOrderValue[] = ["single", "double", "triple"];
const UNDO_LIMIT = 40;
/** His click threshold in canvas pixels: a press that moves less than this is a click. */
const CLICK_SLOP = 14;

export interface DragStart {
  /** The atom the drag started on, or none for a press on empty canvas. */
  objectId?: string;
  atomId?: string;
  /** Canvas pixels. */
  point: Point;
}

export class DrawingEditor {
  document: ChemDraftDocument = emptyGameDocument("nmr-match-draw");
  undoStack: ChemDraftDocument[] = [];
  activeTool: DrawTool = "bond-1";
  isDragging = false;
  dragStart: DragStart | null = null;
  /** The drag preview's end, canvas pixels. */
  dragCurrentPos: Point | null = null;
  /** The existing atom the drag preview has snapped onto, if any. */
  dragTarget: { objectId: string; atomId: string } | null = null;
  hover: NativeMoleculeDeleteTarget | null = null;

  constructor(private readonly onChange: () => void) {}

  get molecules(): MoleculeObject[] {
    return pageMolecules(this.document);
  }

  get isEmpty(): boolean {
    return this.molecules.every(molecule => molecule.atoms.length === 0);
  }

  reset(): void {
    this.document = emptyGameDocument("nmr-match-draw");
    this.undoStack = [];
    this.cancelDrag();
    this.hover = null;
  }

  cancelDrag(): void {
    this.isDragging = false;
    this.dragStart = null;
    this.dragCurrentPos = null;
    this.dragTarget = null;
  }

  /** Replace the document as one undoable edit (an unchanged document is no edit). Returns whether it changed. */
  commit(next: ChemDraftDocument): boolean {
    if (next === this.document) return false;
    this.undoStack.push(this.document);
    if (this.undoStack.length > UNDO_LIMIT) this.undoStack.shift();
    this.document = next;
    this.onChange();
    return true;
  }

  /** Undo the last edit; with nothing to undo it still ends the gesture and repaints (the preview goes). */
  undo(): void {
    this.cancelDrag();
    this.hover = null;
    const previous = this.undoStack.pop();
    if (previous) this.document = previous;
    this.onChange();
  }

  /** Clear the drawing as one edit; an empty drawing still ends the gesture and repaints. */
  clear(): void {
    this.cancelDrag();
    this.hover = null;
    if (this.isEmpty || !this.commit(emptyGameDocument("nmr-match-draw"))) this.onChange();
  }

  /** The atom or bond under a canvas point (ChemDraft's hit test; atoms win over bonds, then the nearest). */
  hitTest(pos: Point): NativeMoleculeDeleteTarget | null {
    const point = toPage(pos);
    let best: NativeMoleculeDeleteTarget | null = null;
    for (const molecule of this.molecules) {
      const hit = findNativeMoleculeDeleteHit(molecule, point);
      if (!hit) continue;
      const better = !best || (hit.kind === "atom" && best.kind === "bond") ||
        (hit.kind === best.kind && hit.distanceToPointer < best.distanceToPointer);
      if (better) best = { ...hit, objectId: molecule.id };
    }
    return best;
  }

  /** Canvas position of an atom. */
  atomPosition(objectId: string, atomId: string): Point | undefined {
    const atom = this.molecules.find(molecule => molecule.id === objectId)?.atoms.find(candidate => candidate.id === atomId);
    return atom ? toCanvas(atom) : undefined;
  }

  private bondToolOrder(): NativeBondOrderValue {
    return ORDERS[(parseInt(this.activeTool.split("-")[1], 10) || 1) - 1] ?? "single";
  }

  private withoutSelection(document: ChemDraftDocument): ChemDraftDocument {
    return document.selection.objectIds.length === 0 ? document : applyPatch(document, { op: "setSelection", objectIds: [] });
  }

  /** A new molecule of one atom at a page point (his atom tool on empty canvas, and the start of a drag). */
  private withLoneAtom(document: ChemDraftDocument, point: Point, element: string): { document: ChemDraftDocument; objectId: string } {
    const taken = new Set(document.pages[0].objects.map(object => object.id));
    let index = taken.size + 1;
    while (taken.has(`mol_atom_${index}`)) index++;
    const objectId = `mol_atom_${index}`;
    const molecule = nativeMolecule(document, objectId, [{ id: "atom_001", element, x: point.x, y: point.y, formalCharge: 0 }], []);
    return { document: applyPatch(this.withoutSelection(document), { op: "addObject", pageId: document.pages[0].id, object: molecule }), objectId };
  }

  /** The document with one bond removed and both its atoms kept (ChemDraft's graph refresh of the rest). */
  private withoutBond(objectId: string, bondId: string): ChemDraftDocument {
    const molecule = this.molecules.find(entry => entry.id === objectId);
    if (!molecule) return this.document;
    const next = refreshNativeSingleBondGraph(molecule, molecule.atoms, molecule.bonds.filter(bond => bond.id !== bondId));
    return applyPatch(this.withoutSelection(this.document), { op: "updateObject", objectId, changes: next });
  }

  private atomExists(objectId: string, atomId: string): boolean {
    return this.molecules.some(molecule => molecule.id === objectId && molecule.atoms.some(atom => atom.id === atomId));
  }

  pointerDown(pos: Point): void {
    const hit = this.hitTest(pos);
    const point = toPage(pos);
    const tool = this.activeTool;
    if (tool === "erase") {
      if (hit?.kind === "bond") this.commit(this.withoutBond(hit.objectId, hit.bondId));
      else if (hit) this.commit(applyNativeMoleculeDeleteTarget(this.document, hit));
      return;
    }
    if (tool === "ring-6") {
      this.commit(applyNativeTemplateToolAtPoint(this.document, point, "benzene"));
      return;
    }
    if (tool.startsWith("atom-")) {
      const element = tool.slice("atom-".length);
      if (hit?.kind === "atom") this.commit(applyNativeAtomElementTarget(this.document, hit, element));
      else this.commit(this.withLoneAtom(this.document, point, element).document);
      return;
    }
    const desired = this.bondToolOrder();
    if (hit?.kind === "bond") {
      const bond = this.molecules.find(molecule => molecule.id === hit.objectId)?.bonds.find(candidate => candidate.id === hit.bondId);
      const current = ORDERS.indexOf(bond?.order as NativeBondOrderValue);
      const next = current >= 0 && ORDERS[current] === desired ? ORDERS[(current + 1) % 3] : desired;
      this.commit(applyNativeMoleculeBondOrderValueTarget(this.document, hit, next));
      return;
    }
    this.isDragging = true;
    this.dragStart = hit?.kind === "atom" ? { objectId: hit.objectId, atomId: hit.atomId, point: this.atomPosition(hit.objectId, hit.atomId) ?? pos } : { point: pos };
    this.dragCurrentPos = this.dragStart.point;
  }

  /** An atom under a canvas point other than the drag's own start atom. */
  private otherAtomAt(pos: Point, start: DragStart): { objectId: string; atomId: string } | null {
    const hit = this.hitTest(pos);
    if (hit?.kind !== "atom" || (hit.objectId === start.objectId && hit.atomId === start.atomId)) return null;
    return { objectId: hit.objectId, atomId: hit.atomId };
  }

  /**
   * Hover and the drag preview (his 30° snap at one bond length, or onto the atom under the pointer). When
   * the snapped end lands on an existing atom, the preview ends on that atom and it is the drag's target:
   * the release does exactly what the preview shows.
   */
  pointerMove(pos: Point): void {
    const hit = this.hitTest(pos);
    this.hover = hit;
    if (!this.isDragging || !this.dragStart) return;
    const start = this.dragStart;
    const under = this.otherAtomAt(pos, start);
    if (under) {
      this.dragCurrentPos = this.atomPosition(under.objectId, under.atomId) ?? pos;
      this.dragTarget = under;
      return;
    }
    this.dragTarget = null;
    const dx = pos.x - start.point.x;
    const dy = pos.y - start.point.y;
    if (Math.hypot(dx, dy) > CLICK_SLOP) {
      const snapAngle = Math.round(Math.atan2(dy, dx) / (Math.PI / 6)) * (Math.PI / 6);
      const length = documentBondLength(this.document) * DRAWING_ZOOM;
      const snapped = { x: start.point.x + length * Math.cos(snapAngle), y: start.point.y + length * Math.sin(snapAngle) };
      const onAtom = this.otherAtomAt(snapped, start);
      const atomPoint = onAtom ? this.atomPosition(onAtom.objectId, onAtom.atomId) : undefined;
      this.dragTarget = onAtom && atomPoint ? onAtom : null;
      this.dragCurrentPos = atomPoint ?? snapped;
    } else {
      this.dragCurrentPos = pos;
    }
  }

  /** The bond between two atoms of one molecule, if they are bonded. */
  private bondBetween(objectId: string, a: string, b: string) {
    return this.molecules.find(molecule => molecule.id === objectId)?.bonds.find(bond =>
      (bond.fromAtomId === a && bond.toAtomId === b) || (bond.fromAtomId === b && bond.toAtomId === a));
  }

  pointerUp(): void {
    if (!this.isDragging || !this.dragStart) return;
    const start = this.dragStart;
    const end = this.dragCurrentPos ?? start.point;
    const target = this.dragTarget;
    this.cancelDrag();
    // A gesture whose atom has gone (an edit in between) does nothing.
    if (start.objectId && start.atomId && !this.atomExists(start.objectId, start.atomId)) return;
    const moved = Math.hypot(end.x - start.point.x, end.y - start.point.y) >= CLICK_SLOP;
    const bondOrder = this.bondToolOrder();
    // placementAltKey: false is the canvas bond tool's own setting: its drag snaps onto an existing atom.
    const options = { bondOrder, placementAltKey: false };
    let next = this.document;
    const existing = moved && start.objectId && start.atomId && target && target.objectId === start.objectId
      ? this.bondBetween(start.objectId, start.atomId, target.atomId) : undefined;
    if (existing && start.objectId) {
      // His drag across a bond's two atoms: the bond takes the tool's order.
      if (existing.order !== bondOrder) {
        next = applyNativeMoleculeBondOrderValueTarget(this.document, {
          kind: "bond", objectId: start.objectId, bondId: existing.id, fromAtomId: existing.fromAtomId, toAtomId: existing.toAtomId, distanceToPointer: 0
        }, bondOrder);
      }
    } else if (start.objectId && start.atomId) {
      next = moved
        ? nativeFreeformSingleBondToolAtPoint(this.document, start.objectId, start.atomId, toPage(end), options).document
        : nativeSingleBondToolAtPoint(selectDocumentObject(this.document, start.objectId), toPage(start.point), { bondOrder }).document;
    } else if (!moved) {
      next = insertNativeSingleBondMolecule(this.withoutSelection(this.document), toPage(start.point), { bondOrder });
    } else {
      const lone = this.withLoneAtom(this.document, toPage(start.point), "C");
      next = nativeFreeformSingleBondToolAtPoint(lone.document, lone.objectId, "atom_001", toPage(end), options).document;
    }
    if (!this.commit(next)) this.onChange();
  }
}
