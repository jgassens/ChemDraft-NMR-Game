/**
 * Test helper (imported by tests only): a stand-in for Draw mode's canvas, so the page's own logic (reading,
 * predicting, scoring, the timer) can be tested without mounting ChemDraft's editor. A test commits a
 * document as the editor would after an edit; Undo and Clear behave as the editor's history does. The
 * real canvas is tested in drawCanvas.dom.test.tsx.
 */
import type { ChemDraftDocument } from "@chemdraft/chem-core";
import type { DrawSurface, DrawTool } from "./drawSurface";
import { emptyGameDocument, pageMolecules, type Point } from "./molecule";

export class FakeDrawSurface implements DrawSurface {
  /** Loaded (true) or still loading: a test sets it false, then calls `load()`. */
  ready = true;
  document: ChemDraftDocument | undefined = emptyGameDocument("nmr-match-draw");
  tool: DrawTool | null = "bond-1";
  notice: string | undefined;
  active = true;
  readonly selected: DrawTool[] = [];
  private history: ChemDraftDocument[] = [];
  private readonly listeners = new Set<() => void>();

  /** The editor has finished loading. */
  load(): void {
    this.ready = true;
    this.emit();
  }

  get canClear(): boolean {
    return this.ready && !!this.document && pageMolecules(this.document).length > 0;
  }

  /** An edit on the canvas: the new document, one undo step. */
  commit(next: ChemDraftDocument): void {
    if (this.document) this.history.push(this.document);
    this.document = next;
    this.emit();
  }

  selectTool(tool: DrawTool): void {
    this.selected.push(tool);
    this.tool = tool;
    this.emit();
  }

  undo(): void {
    const previous = this.history.pop();
    if (!previous) return;
    this.document = previous;
    this.emit();
  }

  clear(): void {
    this.commit(emptyGameDocument("nmr-match-draw"));
  }

  /** A new problem: an empty drawing on a fresh history. */
  newProblem(): void {
    this.history = [];
    this.document = emptyGameDocument("nmr-match-draw");
    this.emit();
  }

  setActive(active: boolean): void {
    this.active = active;
  }

  pageToHost(point: Point): Point {
    return { x: point.x, y: point.y };
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  onViewChange(): () => void {
    return () => undefined;
  }

  dispose(): void {
    this.listeners.clear();
  }

  private emit(): void {
    for (const listener of [...this.listeners]) listener();
  }
}
