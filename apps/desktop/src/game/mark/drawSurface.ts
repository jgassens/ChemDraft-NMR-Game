/**
 * Draw mode's drawing surface as Mark's page sees it: the document being drawn and a few selectors. The
 * surface is ChemDraft's own editor canvas (chemdraftSurface.tsx); this interface is all the page uses of
 * it, so the page's tests can run on a stand-in without mounting the editor.
 *
 * Mark's toolbar buttons only select ChemDraft's tools (TOOL_COMMANDS): every press, drag, click and key on
 * the canvas is then handled by ChemDraft exactly as in the desktop app.
 */
import type { ChemDraftDocument } from "@chemdraft/chem-core";
import { isBlockedByModalDialog, shouldIgnoreShortcutTarget } from "@chemdraft/shortcut-engine";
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
  selectTool(tool: DrawTool): void;
  undo(): void;
  /** Whether Clear has a drawing to clear (false on an empty canvas and while the editor loads). */
  readonly canClear: boolean;
  /** The toolbar's Clear: the drawing emptied as one undoable edit. */
  clear(): void;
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
