/**
 * Draw mode's drawing surface: ChemDraft's own editor canvas. It mounts the desktop app's MainWindow in
 * the game configuration (the game build's MODE), the component the classic game (/classic/) runs, so
 * every pointer and keyboard gesture on the canvas is ChemDraft's: bond, chain and ring tools with their
 * hover previews and snapping, ring fusion onto a bond and attachment at an atom, bond-order cycling,
 * atom-label typing and abbreviations, hover hotkeys (o, n, s, …), selection, moves, and undo and redo
 * through ChemDraft's history. MainWindow's game layout and element bar publish their document and
 * actions to Mark's page (editorBridge.ts) instead of drawing the classic game around the canvas.
 *
 * Mark's toolbar selects ChemDraft's tools by command id through the DOM command event every runtime of
 * MainWindow listens to (the native palette's and menus' path into the command registry), and arms an
 * element through the element bar's own action. ChemDraft's tool card, menus and context menus are not
 * shown (styles/editor.css); its hidden tool card still renders, so its element bar publishes. The surface
 * is ready once MainWindow has published both; the page loads this module after its own first paint
 * (deferredSurface.ts, main.ts).
 */
import { lazy, StrictMode, Suspense } from "react";
import {
  applyPatch, toEngineDocument, type ChemDraftDocument, type DocumentHistory, type DocumentPage, type ElectronMarkObject, type MoleculeObject
} from "@chemdraft/chem-core";
import { measureObjectDepiction } from "@chemdraft/layout-engine";
import { createRoot } from "react-dom/client";
import { isBlockedByModalDialog } from "@chemdraft/shortcut-engine";
import "../../App.css";
import "./styles/editor.css";
import { nativeBondStyleForToolCommand, normalizeCommittedDocument } from "../../documentWorkflow";
import { installDropNavigationGuard } from "../../imageDrop/dropNavigationGuard";
import type { InitialPageView } from "../../initialPageView";
import type { MainWindowProps } from "../../MainWindow";
import { activeMoleculePage } from "../../plugins/selectionSnapshot";
import { runShortcutDefaultMigration } from "../../shortcutDefaultMigration";
import { DOM_COMMAND_EVENT } from "../../window-manager";
import type { GameElement } from "../ui/GameElementBar";
import { markEditorBridge, type AppendDrawingResult, type AppendDrawingSource } from "./editorBridge";
import {
  appendedMoleculeChange, DRAFT_RESTORE_REFUSED, DRAW_COVER_ATTRIBUTE, drawToolForCommand, TOOL_COMMANDS, uncoveredBox, type DrawTool, type EditorSurface
} from "./drawSurface";
import { createMarkDrawDocument } from "./drawPage";
import { DRAWING_ZOOM, emptyGameDocument, pageMolecules, readDrawing, type Point } from "./molecule";
import {
  LANDSCAPE_PHONE_MEDIA_QUERY, UPRIGHT_PHONE_MEDIA_QUERY, isLandscapePhoneSize, isPhoneSize, phoneDrawingViewPlan
} from "./phoneLayout";

// As App.tsx loads it: after the one-time shortcut-default migration, so the first render uses its keys.
// The game layout is loaded with it, so MainWindow's own fallback for it (the classic loading card) is
// never shown on Mark's page.
const MainWindow = lazy(() => Promise.all([import("../../MainWindow"), runShortcutDefaultMigration(), import("../ui/GameLayout")])
  .then(([module]) => ({ default: module.MainWindow })));

export const EDITOR_INACTIVE_CLASS = "mark-editor-inactive";

/**
 * Draw mode's starting view: Mark Elliott's drawing size (his canvas's DRAWING_ZOOM, a default bond about
 * 38 px on screen), not the 120% the game build gives the classic game. MainWindow honours it only in the
 * game build, at mount and on each new problem; the player's own zoom is untouched until then.
 */
export const MARK_DRAW_PAGE_VIEW: InitialPageView = { scale: DRAWING_ZOOM };

export interface ChemDraftSurfaceOptions {
  /** Extra MainWindow props (tests: shortcut platform, palette mode). The game passes none, as App.tsx does; the
   *  Problem Setter passes windowTitle false, so its page keeps its own title. */
  mainWindowProps?: Partial<MainWindowProps>;
  /**
   * The drawing the editor opens with, in place of Draw mode's empty page (the problem-set builder restores a
   * saved draft). Read once, when the editor mounts; its history starts there, so Undo never removes it.
   * The editor normalizes every document it opens (MainWindow), which can read old data differently: a
   * floating charge mark beside an atom, saved before marks were tied to atoms, would charge that atom. A
   * drawing that normalization would change (initialDocumentChange) is refused: createChemDraftSurface throws
   * a DraftRestoreRefusedError (`name` "DraftRestoreRefused") before mounting anything, and the page discards the
   * draft and says so.
   */
  initialDocument?: ChemDraftDocument;
  /**
   * False: MainWindow handles no paste (no window paste handler, no Paste command), and the host page routes
   * pastes itself (the problem-set builder, through appendDrawing). Left out, MainWindow pastes as in the game.
   */
  windowPaste?: boolean;
}

/** How the game reads a drawing: its status (ready, or refused and why) and, when ready, its chemistry as
 *  OpenChemLib's isomeric canonical SMILES (charges and isotopes included). */
function drawingReading(document: ChemDraftDocument): string {
  const read = readDrawing(document);
  let smiles: string | undefined;
  if (read.status === "ready") {
    try {
      smiles = read.molecule.toIsomericSmiles();
    } catch (error) {
      smiles = `unwritable: ${(error as Error).message}`;
    }
  }
  return JSON.stringify([read.status, read.message ?? null, smiles ?? null]);
}

/** `molecule` read alone, as the problem-set builder reads each object (drawingReading). */
function moleculeReading(molecule: MoleculeObject): string {
  return drawingReading(applyPatch(emptyGameDocument("restore-read"), { op: "addObject", pageId: "restore-read-page", object: molecule }));
}

/** What ties an electron mark to the drawing: its kind, charge, radical, anchor (atom, bond or point) and association. */
function markAssociation(mark: ElectronMarkObject): string {
  const { kind, objectId, atomId, bondId, point } = mark.anchor;
  return JSON.stringify([mark.markKind, mark.charge ?? null, mark.radical ?? false, kind, objectId ?? null, atomId ?? null,
    bondId ?? null, point ? [point.x, point.y] : null, mark.atomAssociation ?? null]);
}

const pageMarks = (page: DocumentPage | undefined) =>
  (page?.objects ?? []).filter((object): object is ElectronMarkObject => object.type === "electron-mark");

/**
 * How the editor would change `document` on opening it (MainWindow admits and normalizes every document it opens,
 * as normalizeCommittedDocument), or undefined when it would open exactly as stored. Compared before and after:
 * every molecule, atom by atom (same atoms and bonds, elements, isotopes, charges, radicals, stated hydrogens and
 * positions: appendedMoleculeChange) and as the game reads it alone (ready, or refused and why, and its canonical
 * SMILES); every electron mark's kind, charge and association (its anchor, the atom it is tied to, and whether
 * that tie is explicit); and how the game reads the whole drawing. Throws when `document` is not a valid drawing.
 */
export function initialDocumentChange(document: ChemDraftDocument): string | undefined {
  const opened = normalizeCommittedDocument(toEngineDocument(document));
  for (const page of document.pages) {
    const openedPage = opened.pages.find(candidate => candidate.id === page.id);
    const before = page.objects.filter((object): object is MoleculeObject => object.type === "molecule");
    const after = openedPage?.objects.filter((object): object is MoleculeObject => object.type === "molecule") ?? [];
    if (after.length !== before.length) return `${before.length} molecules were saved but ${after.length} would open`;
    for (const [index, molecule] of before.entries()) {
      const opening = after[index]!;
      if (opening.id !== molecule.id) return `molecule ${molecule.id} would open as ${opening.id}`;
      const change = appendedMoleculeChange(molecule, opening, 0, 0);
      if (change) return `in molecule ${molecule.id}, ${change}`;
      if (moleculeReading(molecule) !== moleculeReading(opening)) return `molecule ${molecule.id} would read differently`;
    }
    const marksBefore = pageMarks(page), marksAfter = new Map(pageMarks(openedPage).map(mark => [mark.id, mark]));
    if (marksAfter.size !== marksBefore.length) return `${marksBefore.length} marks were saved but ${marksAfter.size} would open`;
    for (const mark of marksBefore) {
      const opening = marksAfter.get(mark.id);
      if (!opening) return `mark ${mark.id} would not open`;
      if (markAssociation(opening) !== markAssociation(mark)) return `mark ${mark.id} would be tied differently`;
    }
  }
  if (drawingReading(document) !== drawingReading(opened)) return "the drawing would read differently";
  return undefined;
}

/** A saved drawing (initialDocument) the editor would open changed: refused before anything is mounted. Callers
 *  tell it from other failures by `name` (DRAFT_RESTORE_REFUSED); the message says what would change. */
export class DraftRestoreRefusedError extends Error {
  constructor(change: string) {
    super(`The saved drawing cannot be restored unchanged: ${change}.`);
    this.name = DRAFT_RESTORE_REFUSED;
  }
}

export function createChemDraftSurface(host: HTMLElement, options: ChemDraftSurfaceOptions = {}): EditorSurface {
  // Before anything is mounted or listened to: a draft the editor would open changed is refused outright.
  if (options.initialDocument) {
    const change = initialDocumentChange(options.initialDocument);
    if (change) throw new DraftRestoreRefusedError(change);
  }
  const win = host.ownerDocument.defaultView ?? window;
  const listeners = new Set<() => void>();
  const viewListeners = new Set<() => void>();
  const emit = () => { for (const listener of [...listeners]) listener(); };
  const emitView = () => { for (const listener of [...viewListeners]) listener(); };
  const cleanup: (() => void)[] = [];

  markEditorBridge.hosted = true;
  host.classList.add("mark-editor-host");
  // No ChemDraft context menu in the game: the right-click never reaches the editor (React listens on this host).
  const noContextMenu = (event: Event) => {
    event.preventDefault();
    event.stopImmediatePropagation();
  };
  host.addEventListener("contextmenu", noContextMenu, true);
  cleanup.push(() => host.removeEventListener("contextmenu", noContextMenu, true));
  // As main.tsx: no dropped file navigates the page away.
  cleanup.push(installDropNavigationGuard(win, { acceptsFiles: target => !isBlockedByModalDialog(target) }));

  // The editor's active tool is on its shell (data-active-tool); the canvas scroll and zoom move the view.
  let shell: HTMLElement | null = null;
  let observer: MutationObserver | undefined;
  const watchShell = () => {
    const next = host.querySelector<HTMLElement>("main.app-shell");
    if (next === shell) return;
    observer?.disconnect();
    shell = next;
    if (!shell) return;
    const Observer = (win as Window & { MutationObserver?: typeof MutationObserver }).MutationObserver;
    if (!Observer) return;
    observer = new Observer(records => {
      if (records.some(record => record.target === shell && record.attributeName === "data-active-tool")) emit();
      if (records.some(record => record.attributeName === "style")) emitView();
    });
    observer.observe(shell, { attributes: true, attributeFilter: ["data-active-tool", "style"], subtree: true });
  };
  cleanup.push(() => observer?.disconnect());
  // A new problem's cleared document, until the editor publishes a newer one.
  let cleared: ChemDraftDocument | undefined;
  let latestPublished = markEditorBridge.editor?.document;
  cleanup.push(markEditorBridge.subscribe(() => {
    if (cleared && markEditorBridge.editor?.document !== latestPublished) cleared = undefined;
    latestPublished = markEditorBridge.editor?.document;
    watchShell();
    emit();
  }));
  const onScroll = () => emitView();
  host.addEventListener("scroll", onScroll, true);
  cleanup.push(() => host.removeEventListener("scroll", onScroll, true));

  let surfaceActive = true;
  let fitPending = false;
  let fitFrame: number | undefined;
  let lastHostSize: { width: number; height: number } | undefined;
  let preferredZoom: number | undefined;
  let automaticZoom: number | undefined;
  const activePointers = new Set<number>();
  const phoneMatches = (query: string, fallback: boolean) => {
    try {
      const media = win.matchMedia?.(query);
      if (media) return media.matches;
    } catch { /* A test host without media queries uses its dimensions. */ }
    return fallback;
  };
  const phoneLayout = () => phoneMatches(LANDSCAPE_PHONE_MEDIA_QUERY, false) ||
    phoneMatches(UPRIGHT_PHONE_MEDIA_QUERY, false) || isPhoneSize(win.innerWidth, win.innerHeight);
  const landscapePhone = () => phoneMatches(LANDSCAPE_PHONE_MEDIA_QUERY,
    isLandscapePhoneSize(win.innerWidth, win.innerHeight));
  const clientBounds = (bounds: DOMRect) => ({
    left: bounds.left, top: bounds.top, right: bounds.right, bottom: bounds.bottom
  });
  const visibleView = (viewRect: DOMRect, includeModeSwitch: boolean) => {
    const covered = [...host.ownerDocument.querySelectorAll(`[${DRAW_COVER_ATTRIBUTE}]`)]
      .filter(element => !host.contains(element)).map(element => clientBounds(element.getBoundingClientRect()));
    let visible = uncoveredBox(clientBounds(viewRect), covered);
    if (includeModeSwitch) {
      const switchElement = host.ownerDocument.getElementById("mode-switch");
      if (switchElement) {
        const uncovered = uncoveredBox(visible, [clientBounds(switchElement.getBoundingClientRect())]);
        if (uncovered.right - uncovered.left >= 64 && uncovered.bottom - uncovered.top >= 64) visible = uncovered;
      }
    }
    return visible;
  };

  const fitDrawing = () => {
    fitFrame = undefined;
    if (disposed || !fitPending || !surfaceActive || activePointers.size) return;
    const editor = markEditorBridge.editor;
    const place = editor?.placeDrawingView;
    const pageElement = host.querySelector<HTMLElement>(".page");
    const page = editor?.document ? activeMoleculePage(editor.document) : undefined;
    if (!editor || !place || !pageElement || !page) return;
    const viewRect = host.getBoundingClientRect();
    const rect = pageElement.getBoundingClientRect();
    if (!(viewRect.width > 0) || !(viewRect.height > 0) || !(rect.width > 0) || !(rect.height > 0)) return;
    const scale = rect.width / page.width;
    const molecules = pageMolecules(editor.document);
    if (!phoneLayout()) {
      fitPending = false;
      preferredZoom = undefined;
      automaticZoom = undefined;
      const pageCoversCanvas = rect.left <= viewRect.left + 0.5 && rect.top <= viewRect.top + 0.5 &&
        rect.right >= viewRect.right - 0.5 && rect.bottom >= viewRect.bottom - 0.5;
      if (!page.objects.length && !pageCoversCanvas) {
        const visible = visibleView(viewRect, false);
        place({ scale, pagePoint: { x: page.width / 2, y: page.height / 2 },
          clientPoint: { x: (visible.left + visible.right) / 2, y: (visible.top + visible.bottom) / 2 } });
        emitView();
      }
      return;
    }
    if (preferredZoom !== undefined && automaticZoom !== undefined && Math.abs(scale - automaticZoom) > 0.001) {
      preferredZoom = undefined;
      automaticZoom = undefined;
    }
    const visible = visibleView(viewRect, landscapePhone());
    fitPending = false;
    if (!molecules.length) {
      place({ scale, pagePoint: { x: page.width / 2, y: page.height / 2 },
        clientPoint: { x: (visible.left + visible.right) / 2, y: (visible.top + visible.bottom) / 2 } });
      emitView();
      return;
    }
    const left = Math.min(...molecules.map(molecule => molecule.x));
    const top = Math.min(...molecules.map(molecule => molecule.y));
    const right = Math.max(...molecules.map(molecule => molecule.x + molecule.width));
    const bottom = Math.max(...molecules.map(molecule => molecule.y + molecule.height));
    const clientBox = (box: { x: number; y: number; width: number; height: number }) => ({
      left: rect.left + box.x * rect.width / page.width,
      top: rect.top + box.y * rect.height / page.height,
      right: rect.left + (box.x + box.width) * rect.width / page.width,
      bottom: rect.top + (box.y + box.height) * rect.height / page.height
    });
    const drawing = clientBox({ x: left, y: top, width: right - left, height: bottom - top });
    const measuredInk = molecules.map(molecule => measureObjectDepiction(page, molecule)?.bounds);
    const ink = measuredInk.every(bounds => bounds != null) ? clientBox({
      x: Math.min(...measuredInk.map(bounds => bounds!.x)),
      y: Math.min(...measuredInk.map(bounds => bounds!.y)),
      width: Math.max(...measuredInk.map(bounds => bounds!.x + bounds!.width)) - Math.min(...measuredInk.map(bounds => bounds!.x)),
      height: Math.max(...measuredInk.map(bounds => bounds!.y + bounds!.height)) - Math.min(...measuredInk.map(bounds => bounds!.y))
    }) : drawing;
    const plan = phoneDrawingViewPlan({ drawing, ink, visible, scale, preferredScale: preferredZoom });
    if (!plan) return;
    if (preferredZoom !== undefined && Math.abs(plan.scale - preferredZoom) <= 0.001) {
      preferredZoom = undefined;
      automaticZoom = undefined;
    } else if (plan.scale < scale - 0.001) {
      preferredZoom ??= scale;
      automaticZoom = plan.scale;
    } else if (preferredZoom !== undefined) {
      automaticZoom = plan.scale;
    }
    place({ scale: plan.scale,
      pagePoint: { x: (left + right) / 2, y: (top + bottom) / 2 },
      clientPoint: plan.clientCentre });
    emitView();
  };
  const scheduleFit = () => {
    if (disposed || fitFrame !== undefined || !fitPending || !surfaceActive || activePointers.size) return;
    fitFrame = win.requestAnimationFrame(fitDrawing);
  };
  const checkHostSize = () => {
    const rect = host.getBoundingClientRect();
    if (!(rect.width > 0) || !(rect.height > 0)) return;
    if (lastHostSize && (Math.abs(rect.width - lastHostSize.width) > 0.01 || Math.abs(rect.height - lastHostSize.height) > 0.01)) {
      fitPending = true;
    }
    lastHostSize = { width: rect.width, height: rect.height };
    const editor = markEditorBridge.editor;
    if (surfaceActive && editor?.initialViewPending?.()) editor.placeInitialDrawingView?.();
    scheduleFit();
  };
  const ResizeObserverClass = (win as Window & { ResizeObserver?: typeof ResizeObserver }).ResizeObserver;
  const hostObserver = ResizeObserverClass ? new ResizeObserverClass(checkHostSize) : undefined;
  hostObserver?.observe(host);
  win.addEventListener("resize", checkHostSize);
  cleanup.push(() => {
    hostObserver?.disconnect();
    win.removeEventListener("resize", checkHostSize);
    if (fitFrame !== undefined) win.cancelAnimationFrame(fitFrame);
  });
  const onCanvasPointerDown = (event: PointerEvent) => { activePointers.add(event.pointerId); };
  const onCanvasPointerEnd = (event: PointerEvent) => {
    activePointers.delete(event.pointerId);
    if (!activePointers.size) scheduleFit();
  };
  host.addEventListener("pointerdown", onCanvasPointerDown, true);
  host.addEventListener("lostpointercapture", onCanvasPointerEnd, true);
  win.addEventListener("pointerup", onCanvasPointerEnd, true);
  win.addEventListener("pointercancel", onCanvasPointerEnd, true);
  cleanup.push(() => {
    host.removeEventListener("pointerdown", onCanvasPointerDown, true);
    host.removeEventListener("lostpointercapture", onCanvasPointerEnd, true);
    win.removeEventListener("pointerup", onCanvasPointerEnd, true);
    win.removeEventListener("pointercancel", onCanvasPointerEnd, true);
  });

  const initialDocument = options.initialDocument ?? createMarkDrawDocument({
    windowWidth: win.innerWidth,
    windowHeight: win.innerHeight,
    screenWidth: win.screen?.width,
    screenHeight: win.screen?.height,
    phone: phoneLayout()
  });
  // Hidden (setActive(false)), the editor's window and document key and clipboard handlers do nothing
  // (MainWindowProps.inputActive): a key pressed elsewhere on the page never edits the drawing.
  let disposed = false;
  const inputActive = () => surfaceActive && !disposed;
  const root = createRoot(host);
  const initialPageView: InitialPageView = {
    ...MARK_DRAW_PAGE_VIEW,
    centreWithin: () => visibleView(host.getBoundingClientRect(), false)
  };
  root.render(<StrictMode>
    <Suspense fallback={null}><MainWindow initialPageView={initialPageView} initialDocument={initialDocument}
      {...(options.windowPaste === false ? { windowPaste: false } : {})} {...options.mainWindowProps}
      inputActive={inputActive} /></Suspense>
  </StrictMode>);

  const command = (commandId: string) => {
    win.dispatchEvent(new CustomEvent(DOM_COMMAND_EVENT, { detail: { commandId } }));
  };

  const ready = () => !disposed && markEditorBridge.editor !== undefined && markEditorBridge.elementBar !== undefined;
  const canClear = () => ready() && markEditorBridge.elementBar?.canClear === true;

  return {
    get ready() {
      return ready();
    },
    get document() {
      return cleared ?? markEditorBridge.editor?.document;
    },
    get tool(): DrawTool | null {
      const command = shell?.dataset.activeTool;
      const element = markEditorBridge.elementBar?.element;
      // An armed element is what a click on an atom does only with a bond or selection tool (MainWindow's
      // game click; the eraser deletes instead). With any other tool, chosen by its key (T, the ring keys)
      // or by Mark's toolbar, the tool is what a click does, and that is what his toolbar shows.
      if (element && command && command !== "tool.eraser" &&
        (nativeBondStyleForToolCommand(command) !== undefined || shell?.dataset.activeToolKind === "selection")) {
        return `atom-${element}`;
      }
      return drawToolForCommand(command);
    },
    get notice() {
      return markEditorBridge.editor?.editorNotice?.message;
    },
    get noticeId() {
      return markEditorBridge.editor?.editorNotice?.id;
    },
    selectTool(tool: DrawTool) {
      if (!ready()) return;
      const bar = markEditorBridge.elementBar;
      if (tool.startsWith("atom-")) {
        const element = tool.slice("atom-".length) as GameElement;
        // ChemDraft's bond tool takes every click the armed element does not (one on empty canvas draws a bond).
        command("tool.bond");
        if (bar && bar.element !== element) bar.onElement(element);
        return;
      }
      if (bar?.element) bar.onElement(bar.element);
      const commandId = TOOL_COMMANDS[tool];
      if (commandId) command(commandId);
    },
    undo() {
      if (ready()) command("edit.undo");
    },
    get canClear() {
      return canClear();
    },
    clear() {
      if (canClear()) markEditorBridge.elementBar?.onClear();
    },
    replaceDrawing(molecule: MoleculeObject, undoLabel: string) {
      const replace = ready() ? markEditorBridge.editor?.replaceDrawing : undefined;
      return replace ? replace(molecule, undoLabel) : false;
    },
    captureDrawing() {
      return ready() ? markEditorBridge.editor?.captureDrawing?.() : undefined;
    },
    restoreDrawing(snapshot: DocumentHistory) {
      if (ready()) markEditorBridge.editor?.restoreDrawing?.(snapshot);
    },
    watchDrawingWrites(listener: () => void) {
      return ready() ? markEditorBridge.editor?.watchDrawingWrites?.(listener) : undefined;
    },
    appendDrawing(source: AppendDrawingSource, undoLabel: string): AppendDrawingResult {
      const append = ready() ? markEditorBridge.editor?.appendDrawing : undefined;
      if (!append) return { appended: false, reason: "The editor has not loaded yet.", warnings: [] };
      // The new document reaches `document` once MainWindow publishes it (subscribe's listeners then run).
      return append(source, undoLabel);
    },
    viewCentre() {
      // The part of the page the host shows and nothing covers (the page's marked elements: the spectrum
      // panel), its middle mapped back to page units (pageToHost's inverse). All in client pixels, read now.
      const editor = markEditorBridge.editor;
      const document = editor?.document;
      const pageElement = host.querySelector<HTMLElement>(".page");
      const page = document ? activeMoleculePage(document) : undefined;
      if (!page || !pageElement || !(page.width > 0) || !(page.height > 0)) return undefined;
      // MainWindow will put the page's centre in the uncovered box. A carry before that layout belongs there.
      if (editor?.initialViewPending?.()) return { x: page.width / 2, y: page.height / 2 };
      const rect = pageElement.getBoundingClientRect();
      const view = host.getBoundingClientRect();
      if (!rect.width || !rect.height || !view.width || !view.height) return undefined;
      const shown = {
        left: Math.max(rect.left, view.left), right: Math.min(rect.right, view.right),
        top: Math.max(rect.top, view.top), bottom: Math.min(rect.bottom, view.bottom)
      };
      if (shown.right <= shown.left || shown.bottom <= shown.top) return undefined;
      const covered = [...host.ownerDocument.querySelectorAll(`[${DRAW_COVER_ATTRIBUTE}]`)]
        .filter(element => !host.contains(element)).map(element => element.getBoundingClientRect());
      const { left, right, top, bottom } = uncoveredBox(shown, covered);
      return {
        x: ((left + right) / 2 - rect.left) * page.width / rect.width,
        y: ((top + bottom) / 2 - rect.top) * page.height / rect.height
      };
    },
    newProblem() {
      const editor = markEditorBridge.editor;
      if (!editor) return;
      preferredZoom = undefined;
      automaticZoom = undefined;
      fitPending = false;
      cleared = editor.newDrawing();
      latestPublished = editor.document;
    },
    setActive(active: boolean) {
      surfaceActive = active;
      host.classList.toggle(EDITOR_INACTIVE_CLASS, !active);
      host.setAttribute("aria-hidden", String(!active));
      // Hidden (Fragments mode), nothing in the editor takes focus, Tab or a click.
      host.toggleAttribute("inert", !active);
      if (active) {
        checkHostSize();
        scheduleFit();
        emitView();
      }
    },
    pageToHost(point: Point) {
      const document = markEditorBridge.editor?.document;
      const pageElement = host.querySelector<HTMLElement>(".page");
      const page = document ? activeMoleculePage(document) : undefined;
      if (!page || !pageElement || !(page.width > 0) || !(page.height > 0)) return undefined;
      const rect = pageElement.getBoundingClientRect();
      if (!rect.width || !rect.height) return undefined;
      const origin = host.getBoundingClientRect();
      return {
        x: rect.left - origin.left + point.x * rect.width / page.width,
        y: rect.top - origin.top + point.y * rect.height / page.height
      };
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    onViewChange(listener: () => void) {
      viewListeners.add(listener);
      return () => viewListeners.delete(listener);
    },
    dispose() {
      disposed = true;
      for (const remove of cleanup) remove();
      root.unmount();
      listeners.clear();
      viewListeners.clear();
      markEditorBridge.reset();
      host.classList.remove("mark-editor-host", EDITOR_INACTIVE_CLASS);
      host.removeAttribute("inert");
    }
  };
}
