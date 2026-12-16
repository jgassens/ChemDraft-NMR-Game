// @vitest-environment jsdom
/**
 * Fragments -> Draw on the page (fragmentCarry.ts): the Fragments structure is drawn on an empty Draw page as
 * one undoable edit, a drawing already there is only replaced when the player asks, and an unchanged
 * assembly is never carried twice.
 */
import { applyPatch, type ChemDraftDocument, type TextObject } from "@chemdraft/chem-core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeResult } from "../../../../../games/nmr-game/src/tests/fakePrediction";
import { readAssembledGraph } from "./assembledStructure";
import { mountMarkGame, type MarkGame } from "./app";
import type { PortRef } from "./assembly";
import { DRAW_COVER_ATTRIBUTE } from "./drawSurface";
import { CARRY_OFFER_NOTICE, CARRY_UNAVAILABLE_NOTICE } from "./fragmentCarry";
import { canonicalSmiles, CARRY_UNDO_LABEL } from "./fragmentsToDraw";
import { MARK_BODY_CLASS, MARK_BODY_HTML } from "./markup";
import { emptyGameDocument, pageMolecules, readDrawing } from "./molecule";
import type { MarkPredictor, ModelStatus } from "./predictor";
import { drawnDocument } from "./testMolecules";
import { FakeDrawSurface } from "./testSurface";
import { TUTORIAL_SEEN_KEY } from "./tutorial";

function predictor(onStatus: (status: ModelStatus) => void): MarkPredictor {
  onStatus({ state: "unavailable" });
  return {
    predict: async () => ({ result: fakeResult([{ nucleus: "1H", peaks: [{ ppm: 2.05, nH: 3, multiplicity: "s" }] }]), atomIds: [] }),
    close: vi.fn()
  };
}

const text = (id: string) => document.getElementById(id)?.textContent?.trim();
const hidden = (id: string) => document.getElementById(id)!.classList.contains("hidden");
const port = (fragmentId: number, index: number): PortRef => ({ fragmentId, portId: `port-${fragmentId}-${index}` });
/** The document with a text annotation added to its first page. */
const withText = (document: ChemDraftDocument, id = "note"): ChemDraftDocument => {
  const note: TextObject = { id, type: "text", x: 40, y: 300, width: 100, height: 20, rotation: 0, text: "my note", spans: [], style: {} };
  return applyPatch(document, { op: "addObject", pageId: document.pages[0].id, object: note });
};
const pageObjects = (document: ChemDraftDocument) => document.pages[0].objects.map(object => [object.type, object.id]);

beforeEach(() => localStorage.setItem(TUTORIAL_SEEN_KEY, "1"));

describe("Fragments -> Draw", () => {
  let game: MarkGame | undefined;
  let surface: FakeDrawSurface;

  beforeEach(() => {
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
    document.body.className = MARK_BODY_CLASS;
    document.body.innerHTML = MARK_BODY_HTML;
    surface = new FakeDrawSurface();
    game = mountMarkGame(document, { createDrawSurface: () => surface, createPredictor: predictor, debounceMs: 0, autoDismissSplash: false });
    game.dismissSplashScreen();
  });

  afterEach(() => {
    game?.dispose();
    game = undefined;
    vi.restoreAllMocks();
    document.body.innerHTML = "";
  });

  /** Problem 1 (ethyl acetate, Mark's fragments): CH3-CH2 joined, the rest open. */
  const buildPartial = () => {
    game!.setMode("fragments");
    expect(game!.assembly.join(port(0, 0), port(1, 0))).toBe(true);
    game!.refresh();
  };
  const assembledSmiles = () => canonicalSmiles(readAssembledGraph(game!.assembly.structureGraph()));
  const drawnSmiles = () => canonicalSmiles(readDrawing(surface.document));

  it("carries the Fragments structure onto an empty Draw page as one undoable edit, read and checked as a drawing", () => {
    buildPartial();
    expect(assembledSmiles()).toBe("CC");
    game!.setMode("draw");
    expect(surface.replaced).toEqual([CARRY_UNDO_LABEL]);
    expect(pageMolecules(surface.document!)).toHaveLength(1);
    expect(drawnSmiles()).toBe("CC");
    expect(text("drawn-formula")).toBe("C2H6");
    expect(hidden("carry-notice")).toBe(true);
    // Undo takes it away again.
    surface.undo();
    expect(pageMolecules(surface.document!)).toHaveLength(0);
    expect(text("drawn-formula")).toBe("—");
  });

  it("counts a carried answer as solved in Draw mode, as if drawn", () => {
    game!.setMode("fragments");
    for (const [a, b] of [[port(0, 0), port(1, 0)], [port(1, 1), port(2, 0)], [port(2, 1), port(3, 0)], [port(3, 1), port(4, 0)]]) {
      expect(game!.assembly.join(a, b)).toBe(true);
    }
    game!.refresh();
    game!.setMode("draw");
    expect(drawnSmiles()).toBe(canonicalSmiles(readDrawing(drawnDocument(["C", "C", "O", "C", "O", "C"], [[0, 1, 1], [1, 2, 1], [2, 3, 1], [3, 4, 2], [3, 5, 1]]))));
    expect(text("match-text")).toBe("Matched!");
  });

  it("does not carry an unchanged assembly again after the player cleared Draw, and carries a changed one", () => {
    buildPartial();
    game!.setMode("draw");
    expect(surface.replaced).toHaveLength(1);
    surface.clear();
    game!.setMode("fragments");
    game!.setMode("draw");
    expect(pageMolecules(surface.document!)).toHaveLength(0);
    expect(surface.replaced).toHaveLength(1);
    // The assembly changes: the next switch takes it along.
    game!.setMode("fragments");
    expect(game!.assembly.join(port(1, 1), port(2, 0))).toBe(true);
    game!.refresh();
    game!.setMode("draw");
    expect(surface.replaced).toHaveLength(2);
    expect(drawnSmiles()).toBe("CCO");
  });

  it("never replaces a drawing silently: it offers to, and the replacement is one undoable edit", () => {
    surface.commit(drawnDocument(["C", "O"], [[0, 1, 1]]));
    const drawing = surface.document;
    buildPartial();
    game!.setMode("draw");
    expect(surface.document).toBe(drawing);
    expect(surface.replaced).toEqual([]);
    expect(hidden("carry-notice")).toBe(false);
    expect(text("carry-notice-text")).toBe(CARRY_OFFER_NOTICE);
    const replace = document.getElementById("btn-carry-replace") as HTMLButtonElement;
    expect(replace.classList.contains("hidden")).toBe(false);
    expect(replace.textContent).toBe("Replace with Fragments structure");

    replace.click();
    expect(surface.replaced).toEqual([CARRY_UNDO_LABEL]);
    expect(drawnSmiles()).toBe("CC");
    expect(hidden("carry-notice")).toBe(true);
    surface.undo();
    expect(surface.document).toBe(drawing);
  });

  it("hides the offer when the drawing or the problem changes, on dismiss or Escape, and on leaving Draw", () => {
    surface.commit(drawnDocument(["C", "O"], [[0, 1, 1]]));
    buildPartial();
    const offer = () => {
      game!.setMode("fragments");
      game!.setMode("draw");
      expect(hidden("carry-notice")).toBe(false);
    };
    offer();
    surface.commit(drawnDocument(["C", "N"], [[0, 1, 1]]));
    expect(hidden("carry-notice")).toBe(true);

    offer();
    (document.getElementById("btn-dismiss-carry-notice") as HTMLButtonElement).click();
    expect(hidden("carry-notice")).toBe(true);

    offer();
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(hidden("carry-notice")).toBe(true);

    offer();
    game!.setMode("fragments");
    expect(hidden("carry-notice")).toBe(true);

    game!.setMode("draw");
    expect(hidden("carry-notice")).toBe(false);
    game!.loadProblem(1);
    expect(hidden("carry-notice")).toBe(true);
    expect(surface.replaced).toEqual([]);
  });

  it("does not offer a drawing that already is the Fragments structure", () => {
    surface.commit(drawnDocument(["C", "C"], [[0, 1, 1]]));
    buildPartial();
    game!.setMode("draw");
    expect(hidden("carry-notice")).toBe(true);
    expect(surface.replaced).toEqual([]);
  });

  it("carries nothing without an assembly, and the Draw -> Fragments direction carries nothing", () => {
    // A new problem in Draw mode: no assembly until Fragments mode deals one.
    game!.setMode("draw");
    expect(surface.replaced).toEqual([]);
    surface.commit(drawnDocument(["C", "O"], [[0, 1, 1]]));
    game!.setMode("fragments");
    // Fragments mode deals its own pieces; the drawing is not taken there.
    expect(game!.assembly.fragments.length).toBeGreaterThan(0);
    // No card is the current piece yet: nothing is read.
    expect(game!.assembly.structureGraph()).toBeNull();
  });

  it("never carries onto a page holding only a text annotation: it offers, and the replacement keeps the text", () => {
    surface.commit(withText(emptyGameDocument("nmr-match-draw")));
    const annotated = surface.document;
    buildPartial();
    game!.setMode("draw");
    expect(surface.document).toBe(annotated);
    expect(surface.replaced).toEqual([]);
    expect(text("carry-notice-text")).toBe(CARRY_OFFER_NOTICE);

    (document.getElementById("btn-carry-replace") as HTMLButtonElement).click();
    expect(surface.replaced).toEqual([CARRY_UNDO_LABEL]);
    expect(drawnSmiles()).toBe("CC");
    expect(pageObjects(surface.document!)).toEqual([["text", "note"], ["molecule", "fragments-structure"]]);
  });

  it("replaces only the molecules of a drawing with annotations: text stays", () => {
    surface.commit(withText(drawnDocument(["C", "O"], [[0, 1, 1]])));
    buildPartial();
    game!.setMode("draw");
    (document.getElementById("btn-carry-replace") as HTMLButtonElement).click();
    expect(drawnSmiles()).toBe("CC");
    expect(pageObjects(surface.document!)).toEqual([["text", "note"], ["molecule", "fragments-structure"]]);
  });

  it("hides the offer on any change to the page, a text annotation included", () => {
    surface.commit(drawnDocument(["C", "O"], [[0, 1, 1]]));
    buildPartial();
    game!.setMode("draw");
    expect(hidden("carry-notice")).toBe(false);
    const molecules = pageMolecules(surface.document!);
    surface.commit(withText(surface.document!));
    // The molecules are the very same objects: only the page changed.
    expect(pageMolecules(surface.document!)).toEqual(molecules);
    expect(pageMolecules(surface.document!)[0]).toBe(molecules[0]);
    expect(hidden("carry-notice")).toBe(true);
    expect(hidden("btn-carry-replace")).toBe(true);
  });

  it("still offers an assembly carried before when Draw now holds something different, but never refills an emptied page", () => {
    buildPartial();
    game!.setMode("draw");
    expect(surface.replaced).toEqual([CARRY_UNDO_LABEL]);
    // The player draws something else, then goes to Fragments and back with the assembly unchanged.
    surface.commit(drawnDocument(["C", "N"], [[0, 1, 1]]));
    game!.setMode("fragments");
    game!.setMode("draw");
    expect(hidden("carry-notice")).toBe(false);
    expect(text("carry-notice-text")).toBe(CARRY_OFFER_NOTICE);
    expect(hidden("btn-carry-replace")).toBe(false);
    (document.getElementById("btn-carry-replace") as HTMLButtonElement).click();
    expect(surface.replaced).toEqual([CARRY_UNDO_LABEL, CARRY_UNDO_LABEL]);
    expect(drawnSmiles()).toBe("CC");

    // Cleared on purpose: the unchanged assembly is not drawn again, and nothing is offered.
    surface.clear();
    game!.setMode("fragments");
    game!.setMode("draw");
    expect(surface.replaced).toHaveLength(2);
    expect(hidden("carry-notice")).toBe(true);
  });

  it("marks the spectrum panel as covering Draw's view, which the surface's viewCentre keeps clear of", () => {
    // The page marks it rather than passing it to viewCentre: the deferred surface between the page and the
    // editor forwarded no argument, so a passed box never reached the editor (drawStart.dom.test.tsx).
    expect(document.getElementById("spectrum-panel")!.hasAttribute(DRAW_COVER_ATTRIBUTE)).toBe(true);
    const viewCentre = vi.spyOn(surface, "viewCentre");
    buildPartial();
    game!.setMode("draw");
    expect(surface.replaced).toEqual([CARRY_UNDO_LABEL]);
    expect(viewCentre).toHaveBeenCalledWith();
  });

  it("waits for the editor to load, then carries", () => {
    buildPartial();
    surface.ready = false;
    game!.setMode("draw");
    expect(surface.replaced).toEqual([]);
    surface.load();
    expect(surface.replaced).toEqual([CARRY_UNDO_LABEL]);
    expect(drawnSmiles()).toBe("CC");
  });

  it("says so when the editor does not take the edit, and leaves the drawing", () => {
    vi.spyOn(surface, "replaceDrawing").mockReturnValue(false);
    buildPartial();
    game!.setMode("draw");
    expect(pageMolecules(surface.document!)).toHaveLength(0);
    expect(text("carry-notice-text")).toBe(CARRY_UNAVAILABLE_NOTICE);
    expect(hidden("btn-carry-replace")).toBe(true);
  });
});
