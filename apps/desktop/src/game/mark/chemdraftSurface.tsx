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
import type { ChemDraftDocument, MoleculeObject } from "@chemdraft/chem-core";
import { createRoot } from "react-dom/client";
import { isBlockedByModalDialog } from "@chemdraft/shortcut-engine";
import "../../App.css";
import "./styles/editor.css";
import { nativeBondStyleForToolCommand } from "../../documentWorkflow";
import { installDropNavigationGuard } from "../../imageDrop/dropNavigationGuard";
import type { InitialPageView } from "../../initialPageView";
import type { MainWindowProps } from "../../MainWindow";
import { activeMoleculePage } from "../../plugins/selectionSnapshot";
import { runShortcutDefaultMigration } from "../../shortcutDefaultMigration";
import { DOM_COMMAND_EVENT } from "../../window-manager";
import type { GameElement } from "../ui/GameElementBar";
import { markEditorBridge } from "./editorBridge";
import { DRAW_COVER_ATTRIBUTE, drawToolForCommand, TOOL_COMMANDS, uncoveredBox, type DrawSurface, type DrawTool } from "./drawSurface";
import { DRAWING_ZOOM, type Point } from "./molecule";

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
  /** Extra MainWindow props (tests: shortcut platform, palette mode). The page passes none, as App.tsx does. */
  mainWindowProps?: Partial<MainWindowProps>;
}

export function createChemDraftSurface(host: HTMLElement, options: ChemDraftSurfaceOptions = {}): DrawSurface {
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

  const root = createRoot(host);
  root.render(<StrictMode>
    <Suspense fallback={null}><MainWindow initialPageView={MARK_DRAW_PAGE_VIEW} {...options.mainWindowProps} /></Suspense>
  </StrictMode>);

  const command = (commandId: string) => {
    win.dispatchEvent(new CustomEvent(DOM_COMMAND_EVENT, { detail: { commandId } }));
  };

  let disposed = false;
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
    viewCentre() {
      // The part of the page the host shows and nothing covers (the page's marked elements: the spectrum
      // panel), its middle mapped back to page units (pageToHost's inverse). All in client pixels, read now.
      const document = markEditorBridge.editor?.document;
      const pageElement = host.querySelector<HTMLElement>(".page");
      const page = document ? activeMoleculePage(document) : undefined;
      if (!page || !pageElement || !(page.width > 0) || !(page.height > 0)) return undefined;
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
      cleared = editor.newDrawing();
      latestPublished = editor.document;
    },
    setActive(active: boolean) {
      host.classList.toggle(EDITOR_INACTIVE_CLASS, !active);
      host.setAttribute("aria-hidden", String(!active));
      // Hidden (Fragments mode), nothing in the editor takes focus, Tab or a click.
      host.toggleAttribute("inert", !active);
      if (active) emitView();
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
