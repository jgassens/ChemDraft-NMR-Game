/**
 * Fragments -> Draw, one way (Mark Elliott: "I got half way through a problem in 'fragment' mode and then
 * switched to 'draw' ... one would assume that it would 'take the partial structure with it'").
 *
 * On a switch from Fragments mode to Draw mode, the structure Fragments mode predicts and checks (the current
 * piece, once it holds a join, open valences as hydrogens) is drawn on Draw's page (fragmentsToDraw.ts), as one undoable edit of
 * ChemDraft's editor, so Draw's Undo takes it away again; the page then reads, predicts and checks it as any
 * drawing. Only onto a page with nothing on it (no molecule, text, arrow or other object): a page with
 * anything on it is never changed silently. The Draw notice (#carry-notice) offers "Replace with Fragments
 * structure" instead (one undoable edit too, which replaces the page's molecules and keeps its text, arrows
 * and other annotations), and it goes away when anything on the page or the problem changes, when the player
 * leaves Draw mode, or on its × or Escape. The structure is centred on the part of the view the spectrum
 * panel does not cover (the surface's viewCentre, which keeps clear of the page's DRAW_COVER_ATTRIBUTE
 * elements).
 *
 * An assembly is carried automatically once: switching again with the same assembly (assembledGraphKey)
 * carries nothing onto an empty page, so a player who cleared Draw on purpose is not refilled; a page that
 * holds something else still gets the offer. A new problem forgets what was carried. When the
 * structure cannot be drawn exactly (fragmentsToDraw's read-back check), nothing is drawn and the notice
 * says why. While the editor is still loading, the carry waits for it.
 */
import type { ChemDraftDocument } from "@chemdraft/chem-core";
import { isBlockedByModalDialog } from "@chemdraft/shortcut-engine";
import { activeMoleculePage } from "../../plugins/selectionSnapshot";
import type { AssembledGraph } from "./assembledStructure";
import type { DrawSurface } from "./drawSurface";
import { assembledGraphKey, CARRY_UNDO_LABEL, drawingFromAssembledGraph, pageCentre, sameStructure } from "./fragmentsToDraw";
import { readDrawing } from "./molecule";

/** The notice when the editor did not take the edit (it offers none, or refused it). */
export const CARRY_UNAVAILABLE_NOTICE = "The drawing editor could not take the Fragments structure, so Draw mode keeps its own drawing.";
/** The offer when Draw already has a drawing. */
export const CARRY_OFFER_NOTICE = "Draw mode kept its own drawing. Your Fragments structure can replace it (Undo brings the drawing back).";

export interface FragmentCarry {
  /** The player switched from Fragments mode to Draw mode: carry the structure, or offer to. */
  enterDraw(): void;
  /** The player left Draw mode: the notice goes. */
  leaveDraw(): void;
  /** A new problem: the notice goes and nothing counts as carried. */
  newProblem(): void;
  dispose(): void;
}

export interface FragmentCarryOptions {
  surface: DrawSurface;
  /** Fragments mode's structure now (assembly.structureGraph()). */
  structure: () => AssembledGraph | null;
}

interface Pending {
  graph: AssembledGraph;
  key: string;
  /** Drawn onto an empty page by itself (not an assembly carried before); else only offered. */
  automatic: boolean;
}

type Page = ReturnType<typeof activeMoleculePage> | undefined;

export function createFragmentCarry(doc: Document, { surface, structure }: FragmentCarryOptions): FragmentCarry {
  const byId = (id: string) => {
    const element = doc.getElementById(id);
    if (!element) throw new Error(`Missing #${id}`);
    return element;
  };
  const notice = byId("carry-notice");
  const noticeText = byId("carry-notice-text");
  const replaceButton = byId("btn-carry-replace") as HTMLButtonElement;
  const dismissButton = byId("btn-dismiss-carry-notice") as HTMLButtonElement;

  /** The assembly last drawn on Draw's page (this problem), by key. */
  let carriedKey: string | null = null;
  /** Waiting for the editor to load. */
  let pending: Pending | null = null;
  /** What the shown offer would draw. */
  let offer: Pending | null = null;
  /** The page when the notice was shown (pages are immutable): any change to the page hides it. */
  let shownFor: { page: Page } | null = null;
  let inDraw = false;

  const currentPage = (): Page => (surface.document ? activeMoleculePage(surface.document) : undefined);
  const pageEmpty = (document: ChemDraftDocument) => (activeMoleculePage(document)?.objects.length ?? 0) === 0;

  function show(text: string, withOffer: Pending | null): void {
    noticeText.textContent = text;
    offer = withOffer;
    notice.classList.toggle("carry-offer", withOffer !== null);
    replaceButton.classList.toggle("hidden", withOffer === null);
    notice.classList.remove("hidden");
    shownFor = { page: currentPage() };
  }

  function hide(): void {
    if (notice.classList.contains("hidden") && offer === null) return;
    notice.classList.add("hidden");
    notice.classList.remove("carry-offer");
    noticeText.textContent = "";
    replaceButton.classList.add("hidden");
    offer = null;
    shownFor = null;
  }

  /** Draw the structure in place of whatever is on the page, as one edit; whether it was drawn. */
  function draw(carry: Pending): boolean {
    const document = surface.document;
    if (!document) return false;
    const result = drawingFromAssembledGraph(carry.graph, document, surface.viewCentre() ?? pageCentre(document));
    if (result.status === "none") return false;
    if (result.status === "refused") {
      show(result.reason, null);
      return false;
    }
    if (!surface.replaceDrawing(result.molecule, CARRY_UNDO_LABEL)) {
      show(CARRY_UNAVAILABLE_NOTICE, null);
      return false;
    }
    carriedKey = carry.key;
    hide();
    return true;
  }

  /** Carry what is pending, once the editor has loaded. */
  function settle(): void {
    if (!pending || !inDraw || !surface.ready || !surface.document) return;
    const carry = pending;
    pending = null;
    if (pageEmpty(surface.document)) {
      // An assembly carried before is not drawn again on a page the player emptied.
      if (carry.automatic) draw(carry);
      return;
    }
    // Something is there: never replaced without the player's say, and not offered when it already is the structure.
    const result = drawingFromAssembledGraph(carry.graph, surface.document);
    if (result.status === "none") return;
    if (result.status === "refused") {
      show(result.reason, null);
      return;
    }
    if (sameStructure(readDrawing(surface.document), result.read)) return;
    show(CARRY_OFFER_NOTICE, carry);
  }

  const unsubscribe = surface.subscribe(() => {
    if (shownFor && shownFor.page !== currentPage()) hide();
    settle();
  });

  const onReplace = () => {
    const carry = offer;
    if (!carry || !inDraw) return;
    draw(carry);
  };
  const onDismiss = () => hide();
  // Escape closes the notice (a modal dialog's Escape stays the dialog's).
  const onKey = (event: KeyboardEvent) => {
    if (event.key !== "Escape" || notice.classList.contains("hidden") || isBlockedByModalDialog(event.target)) return;
    hide();
  };
  replaceButton.addEventListener("click", onReplace);
  dismissButton.addEventListener("click", onDismiss);
  doc.addEventListener("keydown", onKey);

  return {
    enterDraw() {
      inDraw = true;
      hide();
      const graph = structure();
      const key = assembledGraphKey(graph);
      pending = graph && key !== null ? { graph, key, automatic: key !== carriedKey } : null;
      settle();
    },
    leaveDraw() {
      inDraw = false;
      pending = null;
      hide();
    },
    newProblem() {
      pending = null;
      carriedKey = null;
      hide();
    },
    dispose() {
      unsubscribe();
      replaceButton.removeEventListener("click", onReplace);
      dismissButton.removeEventListener("click", onDismiss);
      doc.removeEventListener("keydown", onKey);
    }
  };
}
