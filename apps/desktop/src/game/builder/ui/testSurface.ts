/**
 * Test helper (imported by tests only): a stand-in for the builder's canvas, so the page's logic can be tested
 * without mounting ChemDraft's editor (its append, undo and redo on the real editor are tested in
 * mark/editorAppend.dom.test.tsx). Appends add the molecules with fresh object ids, one undo step each.
 */
import { applyPatch, type ChemDraftDocument, type MoleculeObject } from "@chemdraft/chem-core";
import type { AppendDrawingResult, AppendDrawingSource } from "../../mark/editorBridge";
import type { DrawTool } from "../../mark/drawSurface";
import { emptyGameDocument, pageMolecules, type Point } from "../../mark/molecule";
import type { BuilderSurface } from "./page";

export class FakeBuilderSurface implements BuilderSurface {
  ready = true;
  document: ChemDraftDocument | undefined;
  tool: DrawTool | null = "bond-1";
  notice: string | undefined;
  active = true;
  disposed = false;
  readonly appendLabels: string[] = [];
  /** How each append's source came: "list", or "pages:N". */
  readonly appendSources: string[] = [];
  private undoStack: ChemDraftDocument[] = [];
  private redoStack: ChemDraftDocument[] = [];
  private readonly listeners = new Set<() => void>();
  private nextObject = 1;

  constructor(initialDocument?: ChemDraftDocument) {
    this.document = initialDocument ?? emptyGameDocument("builder-canvas");
  }

  get canClear(): boolean {
    return !!this.document && pageMolecules(this.document).length > 0;
  }

  /** An edit on the canvas, one undo step. */
  commit(next: ChemDraftDocument): void {
    if (this.document) this.undoStack.push(this.document);
    this.redoStack = [];
    this.document = next;
    this.emit();
  }

  /** Remove one molecule object, as the eraser would. */
  erase(objectId: string): void {
    const document = this.document!;
    this.commit({ ...document, pages: document.pages.map(page => ({ ...page, objects: page.objects.filter(object => object.id !== objectId) })) });
  }

  selectTool(tool: DrawTool): void {
    this.tool = tool;
    this.emit();
  }

  undo(): void {
    const previous = this.undoStack.pop();
    if (!previous) return;
    if (this.document) this.redoStack.push(this.document);
    this.document = previous;
    this.emit();
  }

  redo(): void {
    const next = this.redoStack.pop();
    if (!next) return;
    if (this.document) this.undoStack.push(this.document);
    this.document = next;
    this.emit();
  }

  clear(): void {
    this.commit(emptyGameDocument("builder-canvas"));
  }

  replaceDrawing(): boolean {
    return false;
  }

  appendDrawing(source: AppendDrawingSource, undoLabel: string): AppendDrawingResult {
    if (!this.ready || !this.document) return { appended: false, reason: "The editor has not loaded yet.", warnings: [] };
    const molecules = Array.isArray(source) ? source as readonly MoleculeObject[]
      : (source as ChemDraftDocument).pages.flatMap(page => page.objects.filter((object): object is MoleculeObject => object.type === "molecule"));
    this.appendSources.push(Array.isArray(source) ? "list" : `pages:${(source as ChemDraftDocument).pages.length}`);
    if (!molecules.length) return { appended: false, reason: "There is no molecule to add.", warnings: [] };
    let next = this.document;
    const ids: string[] = [];
    for (const molecule of molecules) {
      const id = `object-${this.nextObject++}`;
      ids.push(id);
      next = applyPatch(next, { op: "addObject", pageId: next.pages[0]!.id, object: { ...molecule, id } });
    }
    this.appendLabels.push(undoLabel);
    this.commit(next);
    return { appended: true, objectIds: ids, warnings: [] };
  }

  viewCentre(): Point | undefined {
    return undefined;
  }

  newProblem(): void {
    this.undoStack = [];
    this.redoStack = [];
    this.document = emptyGameDocument("builder-canvas");
    this.emit();
  }

  setActive(active: boolean): void {
    this.active = active;
  }

  pageToHost(point: Point): Point {
    return point;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  onViewChange(): () => void {
    return () => undefined;
  }

  dispose(): void {
    this.disposed = true;
    this.listeners.clear();
  }

  private emit(): void {
    for (const listener of [...this.listeners]) listener();
  }
}
