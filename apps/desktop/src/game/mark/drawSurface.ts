/**
 * Draw mode's drawing surface as Mark's page sees it: the document being drawn and a few selectors. The
 * surface is ChemDraft's own editor canvas (chemdraftSurface.tsx); this interface is all the page uses of
 * it, so the page's tests can run on a stand-in without mounting the editor.
 *
 * Mark's toolbar buttons only select ChemDraft's tools (TOOL_COMMANDS): every press, drag, click and key on
 * the canvas is then handled by ChemDraft exactly as in the desktop app.
 */
import type { ChemDraftDocument, MoleculeObject } from "@chemdraft/chem-core";
import { isBlockedByModalDialog, shouldIgnoreShortcutTarget } from "@chemdraft/shortcut-engine";
import type { AppendDrawingResult, AppendDrawingSource } from "./editorBridge";
import type { Point } from "./molecule";

/** Mark's toolbar buttons (data-tool): bonds 1-3, the benzene ring, an element, the eraser. */
export type DrawTool = "bond-1" | "bond-2" | "bond-3" | "ring-6" | `atom-${string}` | "erase";

/** The ChemDraft tool each of Mark's tool buttons selects (an element button arms ChemDraft's element instead). */
export const TOOL_COMMANDS: Readonly<Record<string, string>> = {
  "bond-1": "tool.bond",
  "bond-2": "tool.doubleBond",
  "bond-3": "tool.tripleBond",
  "ring-6": "tool.benzene",
  erase: "tool.eraser"
};

/**
 * Mark's tool keys in Draw mode, as on his own page: 1, 2 and 3 the bond tools, E (either case) the eraser.
 * In the game they replace ChemDraft's own bindings for these keys (keybindingScheme.ts, commands.ts): over
 * a hovered atom 1 grows a single bond, 2 a C=O and 3 a benzene ring; over a hovered bond 1, 2 and 3 set
 * its order; E is the reaction-arrow tool, and over an atom e and E place Et and ester labels. Every other
 * key, the hover element letters (o, n, s, ...) included, stays ChemDraft's.
 */
export const MARK_TOOL_KEYS: Readonly<Record<string, DrawTool>> = {
  "1": "bond-1",
  "2": "bond-2",
  "3": "bond-3",
  e: "erase",
  E: "erase"
};

/**
 * The tool Mark's key selects, or none: never with Ctrl, Cmd or Alt held, during an IME composition, for
 * an event already handled, or while typing in a text field (ChemDraft's atom-label editor, the level
 * select, any input) or inside a modal dialog.
 */
export function markToolForKey(event: KeyboardEvent): DrawTool | undefined {
  if (event.ctrlKey || event.metaKey || event.altKey || event.defaultPrevented) return undefined;
  if (event.isComposing || event.key === "Process" || event.keyCode === 229) return undefined;
  if (!Object.hasOwn(MARK_TOOL_KEYS, event.key)) return undefined;
  if (shouldIgnoreShortcutTarget(event.target, event.key) || isBlockedByModalDialog(event.target)) return undefined;
  return MARK_TOOL_KEYS[event.key];
}

/** Mark's button for a ChemDraft tool, if he has one. */
export function drawToolForCommand(commandId: string | undefined): DrawTool | null {
  const entry = Object.entries(TOOL_COMMANDS).find(([, command]) => command === commandId);
  return (entry?.[0] as DrawTool | undefined) ?? null;
}

/** A box in client (CSS) pixels; a DOMRect is one. */
export interface ClientBox {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

/**
 * Marks an element of Mark's page that lies over Draw's canvas (the spectrum panel, app.ts): the surface's
 * viewCentre keeps clear of each marked element's box. A page attribute the surface reads itself, not an
 * argument, so no wrapper of the surface (deferredSurface.ts) can drop it on the way to the editor.
 */
export const DRAW_COVER_ATTRIBUTE = "data-covers-draw";

/**
 * The part of `view` left visible by `covers` (each laid over it, as the spectrum panel over Draw's
 * editor): for each cover that overlaps, the largest of the strips above, below, left and right of it.
 * A view the covers hide entirely is returned as it is, so there is still somewhere to put a drawing.
 */
export function uncoveredBox(view: ClientBox, covers: readonly ClientBox[]): ClientBox {
  const area = (box: ClientBox) => Math.max(0, box.right - box.left) * Math.max(0, box.bottom - box.top);
  let box: ClientBox = view;
  for (const cover of covers) {
    if (cover.right <= box.left || cover.left >= box.right || cover.bottom <= box.top || cover.top >= box.bottom) continue;
    const strips: ClientBox[] = [
      { ...box, bottom: Math.min(box.bottom, cover.top) },
      { ...box, top: Math.max(box.top, cover.bottom) },
      { ...box, right: Math.min(box.right, cover.left) },
      { ...box, left: Math.max(box.left, cover.right) }
    ];
    const largest = strips.reduce((best, strip) => (area(strip) > area(best) ? strip : best));
    if (area(largest) > 0) box = { left: largest.left, top: largest.top, right: largest.right, bottom: largest.bottom };
  }
  return box;
}

/** A box in page units (an object's bounds on the drawing's page). */
export interface PageBox {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/**
 * Where a block of `size` goes on a page holding `occupied` (the bounds of what is already there), for the
 * problem-set builder's append: the top-left corner of the first spot, in reading order (top to bottom, then
 * left to right), that keeps at least `gap` clear of every occupied box and stays inside the page's margin.
 * Rows run no wider than `rowWidth` from the drawing's left edge (a block wider than that starts a row of its
 * own), so a long series of imports wraps instead of running off to the right. On an empty page the block is
 * centred. Undefined when no spot inside the page is clear (the caller refuses rather than overlap).
 */
export function placeClearOf(
  occupied: readonly PageBox[], size: { width: number; height: number },
  page: { width: number; height: number; margin?: number }, gap: number, rowWidth: number
): Point | undefined {
  const margin = Math.max(0, page.margin ?? 0);
  const fits = (x: number, y: number) => x >= margin - 1e-6 && y >= margin - 1e-6 &&
    x + size.width <= page.width - margin + 1e-6 && y + size.height <= page.height - margin + 1e-6;
  const boxes = occupied.filter(box => [box.x, box.y, box.width, box.height].every(Number.isFinite));
  if (!boxes.length) {
    const centred = { x: (page.width - size.width) / 2, y: (page.height - size.height) / 2 };
    if (fits(centred.x, centred.y)) return centred;
    return fits(margin, margin) ? { x: margin, y: margin } : undefined;
  }
  const left = Math.max(margin, Math.min(...boxes.map(box => box.x)));
  const top = Math.max(margin, Math.min(...boxes.map(box => box.y)));
  const rowRight = left + Math.max(rowWidth, size.width);
  const xs = [...new Set([left, ...boxes.map(box => box.x + box.width + gap)])].sort((a, b) => a - b);
  const ys = [...new Set([top, ...boxes.map(box => box.y + box.height + gap)])].sort((a, b) => a - b);
  const clear = (x: number, y: number) => boxes.every(box =>
    x >= box.x + box.width + gap || x + size.width + gap <= box.x ||
    y >= box.y + box.height + gap || y + size.height + gap <= box.y);
  for (const y of ys) {
    for (const x of xs) {
      if (x < left - 1e-6 || (x > left + 1e-6 && x + size.width > rowRight + 1e-6)) continue;
      if (fits(x, y) && clear(x, y)) return { x, y };
    }
  }
  return undefined;
}

export interface DrawSurface {
  /**
   * The editor has loaded and takes the toolbar's actions. Until then (its code is still loading) the page
   * keeps its toolbar disabled and its timer stopped, and every action here does nothing.
   */
  readonly ready: boolean;
  /** The document on the canvas (its active page is the drawing), or undefined until the editor is ready. */
  readonly document: ChemDraftDocument | undefined;
  /** Mark's button for the editor's current tool (or armed element), or none (a tool he has no button for). */
  readonly tool: DrawTool | null;
  /** The editor's latest refusal, if it is recent. */
  readonly notice: string | undefined;
  /**
   * The latest refusal's id, new with every refusal, so the same message twice counts as two refusals
   * (EditorNotice.id). Left out by a surface whose refusals have no id; the page then tells them apart by text.
   */
  readonly noticeId?: number;
  selectTool(tool: DrawTool): void;
  undo(): void;
  /** Whether Clear has a drawing to clear (false on an empty canvas and while the editor loads). */
  readonly canClear: boolean;
  /** The toolbar's Clear: the drawing emptied as one undoable edit. */
  clear(): void;
  /**
   * Fragments -> Draw (fragmentCarry.ts): the drawing replaced by this molecule as one undoable edit of the
   * editor (on an empty page, the molecule added), so Undo removes it. False when the editor cannot take it
   * (still loading, or a build whose editor does not offer the edit); the drawing is then unchanged.
   */
  replaceDrawing(molecule: MoleculeObject, undoLabel: string): boolean;
  /**
   * The middle of the canvas's visible view, in the drawing's page units, if the canvas is laid out; the
   * view less what the page's elements marked DRAW_COVER_ATTRIBUTE (the spectrum panel) hide of it
   * (uncoveredBox), measured when called.
   */
  viewCentre(): Point | undefined;
  /** A new problem: the drawing emptied on a fresh undo history, and the starting view restored. */
  newProblem(): void;
  /** Draw mode shown (true) or Fragments mode (the surface hidden and inert). */
  setActive(active: boolean): void;
  /** Where a point of the drawing's page is on the surface's host (CSS pixels), if the canvas is laid out. */
  pageToHost(point: Point): Point | undefined;
  /** Called after the document, the tool, the notice or readiness changes. */
  subscribe(listener: () => void): () => void;
  /** Called after the view moves (scroll, zoom), so marks drawn under the canvas can follow. */
  onViewChange(listener: () => void): () => void;
  dispose(): void;
}

export type DrawSurfaceFactory = (host: HTMLElement) => DrawSurface;

/**
 * ChemDraft's editor canvas (chemdraftSurface.tsx) as a host page other than the game uses it: the problem-set
 * builder adds imported molecules to the canvas without touching what is drawn there.
 */
export interface EditorSurface extends DrawSurface {
  /**
   * Add the molecules of `source` to the drawing, clear of everything already on the page, as one undoable
   * edit labelled `undoLabel` that leaves them selected. Refused (nothing changes) while the editor loads, when
   * there is no molecule to add, when no clear spot is left on the page, or when the editor would change
   * the chemistry of a molecule on the way in.
   */
  appendDrawing(source: AppendDrawingSource, undoLabel: string): AppendDrawingResult;
}
