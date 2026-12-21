/**
 * The Problem Setter's canvas: the game's ChemDraft editor surface (mark/chemdraftSurface.tsx) with MainWindow's own
 * paste switched off (the page routes pastes, page.ts) and its window title left to the page, opening a restored draft's drawing when there is one,
 * and with Redo, which the game's surface has no button for. A pinch on the canvas draws or changes nothing
 * (multiTouchGuard.ts).
 * Loaded on demand by main.ts, with MainWindow.
 */
import type { ChemDraftDocument } from "@chemdraft/chem-core";
import { DOM_COMMAND_EVENT } from "../../../window-manager";
import { createChemDraftSurface } from "../../mark/chemdraftSurface";
import { installMultiTouchGuard } from "./multiTouchGuard";
import type { BuilderSurface } from "./page";

export function createBuilderSurface(host: HTMLElement, initialDocument: ChemDraftDocument | undefined): BuilderSurface {
  const win = host.ownerDocument.defaultView ?? window;
  // The page keeps its own title (Problem Setter — NMR Match): the editor does not rename the tab.
  const surface = createChemDraftSurface(host, { windowPaste: false, mainWindowProps: { windowTitle: false }, ...(initialDocument ? { initialDocument } : {}) });
  // A pinch puts the drawing and its history back as they were before its first finger's press.
  const removeGuard = installMultiTouchGuard(host, {
    capture: () => surface.captureDrawing?.(),
    restore: snapshot => surface.restoreDrawing?.(snapshot),
    // Any write the pinch did not make (an import, a paste, an undo) keeps it from putting anything back.
    watch: listener => surface.watchDrawingWrites?.(listener)
  });
  const dispose = surface.dispose.bind(surface);
  return Object.assign(surface, {
    dispose() {
      removeGuard();
      dispose();
    },
    redo() {
      if (surface.ready) win.dispatchEvent(new CustomEvent(DOM_COMMAND_EVENT, { detail: { commandId: "edit.redo" } }));
    }
  });
}
