/**
 * Test helper (imported by tests only): a stand-in for the Problem Setter's canvas, so the page's logic can be
 * tested without mounting ChemDraft's editor (its append, undo and redo on the real editor are tested in
 * mark/editorAppend.dom.test.tsx). Appends add the molecules, and the charge and radical marks that come with
 * them, with fresh object ids, one undo step each. With `publishLater`, an accepted append reaches `document`
 * only after a delay, as MainWindow publishes it.
 */
import { applyPatch, type ChemDraftDocument, type DocumentObject, type MoleculeObject } from "@chemdraft/chem-core";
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
  /** Every append's source, as given. */
  readonly appendedSources: (ChemDraftDocument | readonly MoleculeObject[])[] = [];
  /** Every setActive call, in order. */
  readonly activeLog: boolean[] = [];
  /** Publish accepted appends after this many ms (undefined: at once). */
  publishLater: number | undefined;
  /** The next append is refused with this reason and these warnings. */
  refuseNext: { reason: string; warnings: string[] } | undefined;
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
    this.appendedSources.push(source);
    this.appendSources.push(Array.isArray(source) ? "list" : `pages:${(source as ChemDraftDocument).pages.length}`);
    if (this.refuseNext) {
      const refused = this.refuseNext;
      this.refuseNext = undefined;
      return { appended: false, ...refused };
    }
    const pages: (readonly DocumentObject[])[] = Array.isArray(source) ? [source as readonly MoleculeObject[]]
      : (source as ChemDraftDocument).pages.map(page => page.objects.filter(object => object.type === "molecule" || object.type === "electron-mark"));
    if (!pages.some(objects => objects.some(object => object.type === "molecule"))) return { appended: false, reason: "There is no molecule to add.", warnings: [] };
    let next = this.document;
    const ids: string[] = [];
    for (const objects of pages) {
      // A fresh id per occurrence (the same object listed twice is two molecules); a mark's anchor follows a unique id.
      // Never an id already on the page (a restored draft's), as the editor never reissues one.
      const taken = new Set(next.pages.flatMap(page => page.objects.map(object => object.id)));
      const fresh = objects.map(() => {
        let id: string;
        do id = `object-${this.nextObject++}`; while (taken.has(id));
        return id;
      });
      const counts = new Map<string, number>();
      for (const object of objects) counts.set(object.id, (counts.get(object.id) ?? 0) + 1);
      const renamed = new Map(objects.flatMap((object, index) => (counts.get(object.id) === 1 ? [[object.id, fresh[index]!] as const] : [])));
      for (const [index, object] of objects.entries()) {
        const id = fresh[index]!;
        let copy: DocumentObject = { ...object, id };
        if (copy.type === "electron-mark" && copy.anchor.kind === "atom" && copy.anchor.objectId) {
          copy = { ...copy, anchor: { ...copy.anchor, objectId: renamed.get(copy.anchor.objectId) ?? copy.anchor.objectId } };
        }
        if (copy.type === "molecule") ids.push(id);
        next = applyPatch(next, { op: "addObject", pageId: next.pages[0]!.id, object: copy });
      }
    }
    this.appendLabels.push(undoLabel);
    if (this.publishLater === undefined) this.commit(next);
    else setTimeout(() => this.commit(next), this.publishLater);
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
    this.activeLog.push(active);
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
