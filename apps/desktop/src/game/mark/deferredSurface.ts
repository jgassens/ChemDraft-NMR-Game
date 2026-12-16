/**
 * Draw mode's surface while ChemDraft's editor code loads. Mark's page mounts, renders its first problem and
 * paints first; the editor (the largest part of the game) is fetched only after that first paint
 * (`afterFirstPaint`), never ahead of it, and only while Draw mode is shown: a player who went to Fragments
 * before then fetches it on the first switch back to Draw. Until the editor has loaded and published its
 * document, the surface is not ready: no drawing, no tool, and every action does nothing (the page keeps its
 * toolbar disabled and Draw's clock held meanwhile, app.ts). Then every call goes to the loaded surface. No
 * React and no ChemDraft UI imports: this is on the first paint.
 */
import type { MoleculeObject } from "@chemdraft/chem-core";
import type { DrawSurface, DrawSurfaceFactory, DrawTool } from "./drawSurface";
import type { Point } from "./molecule";

/** The drawing hint while the editor's code could not be fetched (a dropped connection). */
export const EDITOR_LOAD_FAILED_NOTICE = "The drawing editor could not be loaded. Check the connection and reload the page.";

/**
 * Call `start` once the page has painted: on the frame after the current one is drawn (a task queued from
 * the first animation frame runs after its paint). Returns the cancellation.
 */
export function afterFirstPaint(start: () => void, win: Window = window): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const frame = win.requestAnimationFrame(() => { timer = setTimeout(start, 0); });
  return () => {
    win.cancelAnimationFrame(frame);
    if (timer !== undefined) clearTimeout(timer);
  };
}

export interface DeferredSurfaceOptions {
  /** When the page has painted its first problem: schedule `start` and return its cancellation (`afterFirstPaint`). */
  whenPainted?: (start: () => void) => () => void;
}

export function createDeferredDrawSurface(
  host: HTMLElement, load: () => Promise<DrawSurfaceFactory>, options: DeferredSurfaceOptions = {}
): DrawSurface {
  let inner: DrawSurface | undefined;
  let failed = false;
  let disposed = false;
  let active = true;
  let painted = false;
  let loading = false;
  const listeners = new Set<() => void>();
  const viewListeners = new Set<() => void>();
  const emit = (set: Set<() => void>) => { for (const listener of [...set]) listener(); };

  /** Fetch the editor, once: after the first paint, and only for Draw mode. */
  const startLoading = () => {
    if (loading || disposed || !painted || !active) return;
    loading = true;
    load().then(factory => {
      if (disposed) return;
      inner = factory(host);
      if (!active) inner.setActive(false);
      inner.subscribe(() => emit(listeners));
      inner.onViewChange(() => emit(viewListeners));
      emit(listeners);
    }, () => {
      if (disposed) return;
      failed = true;
      emit(listeners);
    });
  };
  // The page is still being set up (mountMarkGame creates its surface before its first problem and toolbar).
  const cancelPaintWait = (options.whenPainted ?? (start => afterFirstPaint(start, host.ownerDocument.defaultView ?? window)))(() => {
    painted = true;
    startLoading();
  });

  return {
    get ready() { return inner?.ready ?? false; },
    get document() { return inner?.document; },
    get tool() { return inner?.tool ?? null; },
    get notice() { return inner ? inner.notice : failed ? EDITOR_LOAD_FAILED_NOTICE : undefined; },
    get noticeId() { return inner?.noticeId; },
    get canClear() { return inner?.canClear ?? false; },
    selectTool(tool: DrawTool) { inner?.selectTool(tool); },
    undo() { inner?.undo(); },
    clear() { inner?.clear(); },
    replaceDrawing(molecule: MoleculeObject, undoLabel: string) { return inner?.replaceDrawing(molecule, undoLabel) ?? false; },
    viewCentre() { return inner?.viewCentre(); },
    newProblem() { inner?.newProblem(); },
    setActive(value: boolean) {
      active = value;
      inner?.setActive(value);
      // The first switch to Draw fetches an editor the page did not need in Fragments mode.
      if (value) startLoading();
    },
    pageToHost(point: Point) { return inner?.pageToHost(point); },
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
      cancelPaintWait();
      inner?.dispose();
      listeners.clear();
      viewListeners.clear();
    }
  };
}
