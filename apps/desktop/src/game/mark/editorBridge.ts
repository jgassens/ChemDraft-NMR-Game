/**
 * The meeting point of NMR Match's Draw mode and ChemDraft's own editor. Draw mode runs the desktop
 * app's MainWindow in its game configuration, exactly as the classic game (/classic/) does: MainWindow
 * renders the game's layout (GameLayout) with the active document and the game's new-drawing action,
 * and puts the game's element bar (GameElementBar) on its tool card. On Mark's page those two
 * components render nothing of the classic game; they publish what MainWindow gives them here, and the
 * page (chemdraftSurface.tsx) reads it. Nothing here edits a document: every edit is MainWindow's own (the
 * Fragments -> Draw carry asks MainWindow to make it, through replaceDrawing).
 *
 * No React and no ChemDraft UI imports, so the classic layout can read `hosted` at no cost.
 */
import type { ChemDraftDocument, DocumentHistory, MoleculeObject } from "@chemdraft/chem-core";
import type { EditorNotice } from "../gameNotice";
import type { GameElement } from "../ui/GameElementBar";

export interface DrawingViewRequest {
  scale: number;
  pagePoint: { x: number; y: number };
  clientPoint: { x: number; y: number };
}

/**
 * What the problem-set builder appends: every molecule of a document (each of its pages placed as one block,
 * keeping its own layout, with the charge and radical marks that belong to its molecules), or loose molecules.
 */
export type AppendDrawingSource = ChemDraftDocument | readonly MoleculeObject[];

/**
 * What an append did. Appended: the new objects' ids (selected on the canvas) and anything the editor had to
 * say about them. Refused: why, and nothing on the page changed (no undo entry either).
 */
export type AppendDrawingResult =
  | { appended: true; objectIds: string[]; warnings: string[] }
  | { appended: false; reason: string; warnings: string[] };

/** What MainWindow hands the game's layout (GameLayout's props). */
export interface EditorEndpoint {
  /** The editor's document, as committed (without a label still being typed). */
  document: ChemDraftDocument;
  /** MainWindow's new problem: the active page emptied on a fresh history, the starting view restored. */
  newDrawing: () => ChemDraftDocument;
  /** The editor's latest refusal (its status row is hidden in the game). */
  editorNotice?: EditorNotice;
  /**
   * Replace everything on the active page with this molecule as one undoable edit labelled `undoLabel`
   * (Fragments -> Draw); whether the edit was made. Left out by an editor that does not offer it: the page
   * then carries nothing and says so.
   */
  replaceDrawing?: (molecule: MoleculeObject, undoLabel: string) => boolean;
  /**
   * Add these molecules to the active page, beside what is there, as one undoable edit labelled
   * `undoLabel` (the problem-set builder's imports). Left out by an editor that does not offer it.
   */
  appendDrawing?: (source: AppendDrawingSource, undoLabel: string) => AppendDrawingResult;
  /**
   * The drawing and its whole history (undo and redo entries) as they are now, opaque to the page, and a return
   * to exactly that: no undo entry is made and the redo entries are the captured ones (the problem-set
   * builder's multi-touch guard undoes a touch press this way). Left out by an editor that does not offer it.
   */
  captureDrawing?: () => DocumentHistory;
  restoreDrawing?: (history: DocumentHistory) => void;
  /**
   * Run `listener` before every write to the drawing and every step through its history (undo and redo included),
   * until the returned function is called: how the multi-touch guard knows a capture is still current.
   */
  watchDrawingWrites?: (listener: () => void) => () => void;
  /** NMR Match's resize fitting: the current zoom and a view-only scroll/zoom placement. */
  drawingViewScale?: () => number;
  placeDrawingView?: (request: DrawingViewRequest) => void;
  /** MainWindow has not placed the starting view yet, and no player scroll or zoom has cancelled it. */
  initialViewPending?: () => boolean;
  /** Retry MainWindow's starting view after a hidden or zero-sized host becomes measurable. */
  placeInitialDrawingView?: () => void;
}

/** What MainWindow hands the element bar on the game's tool card. */
export interface ElementBarEndpoint {
  /** The armed element, applied to the atom the player clicks, or none. */
  element: GameElement | null;
  /** Arm an element, or disarm it when it is the armed one. */
  onElement: (element: GameElement) => void;
  /** The tool card's Clear: the active page emptied as one undoable edit. */
  onClear: () => void;
  canClear: boolean;
}

class MarkEditorBridge {
  /** Set by Mark's page before it mounts MainWindow; the classic page never sets it. */
  hosted = false;
  editor: EditorEndpoint | undefined;
  elementBar: ElementBarEndpoint | undefined;
  private readonly listeners = new Set<() => void>();

  publishEditor(endpoint: EditorEndpoint | undefined): void {
    this.editor = endpoint;
    this.emit();
  }

  publishElementBar(endpoint: ElementBarEndpoint | undefined): void {
    this.elementBar = endpoint;
    this.emit();
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Back to the state of a page that never hosted the editor (tests, and a surface's dispose). */
  reset(): void {
    this.hosted = false;
    this.editor = undefined;
    this.elementBar = undefined;
    this.listeners.clear();
  }

  private emit(): void {
    for (const listener of [...this.listeners]) listener();
  }
}

export const markEditorBridge = new MarkEditorBridge();
