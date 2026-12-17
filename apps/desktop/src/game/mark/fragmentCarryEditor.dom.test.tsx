// @vitest-environment jsdom
/**
 * Fragments -> Draw end to end on ChemDraft's real editor (testCanvas.tsx): MainWindow's replaceDrawing,
 * published through GameLayout, puts the Fragments structure on an empty Draw page as one undoable edit,
 * and replaces a drawing already there only when the player asks, again as one undoable edit.
 */
import { act } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { readAssembledGraph } from "./assembledStructure";
import type { PortRef } from "./assembly";
import { markEditorBridge } from "./editorBridge";
import { CARRY_OFFER_NOTICE } from "./fragmentCarry";
import { canonicalSmiles } from "./fragmentsToDraw";
import { readDrawing } from "./molecule";
import { activeMoleculePage } from "../../plugins/selectionSnapshot";
import { click, key, markDrawLayout, molecules, mountCanvasGame, text, toolbar, useCanvasTestEnvironment } from "./testCanvas";
import { TUTORIAL_SEEN_KEY } from "./tutorial";

vi.hoisted(() => vi.stubEnv("CHEMDRAFT_TOOLBAR_PROFILE", "molecule-drawing"));
vi.mock("@scena/react-ruler", () => ({ default: () => null }));

useCanvasTestEnvironment();
beforeEach(() => window.localStorage.setItem(TUTORIAL_SEEN_KEY, "1"));

const port = (fragmentId: number, index: number): PortRef => ({ fragmentId, portId: `port-${fragmentId}-${index}` });
const hidden = (id: string) => document.getElementById(id)!.classList.contains("hidden");
const drawnSmiles = () => canonicalSmiles(readDrawing(markEditorBridge.editor!.document));
/** The types of the objects on the editor's active page, in order. */
const pageTypes = () => activeMoleculePage(markEditorBridge.editor!.document)!.objects.map(object => object.type);
/** A text annotation from ChemDraft's text tool (T, then a click on the empty page). */
const addText = async (point: { x: number; y: number }) => {
  await key("t");
  await click(point);
  await key("Escape");
};
/** Problem 1 (ethyl acetate): CH3-CH2-O joined in Fragments mode, then back to Draw. */
const assembleEthanolThenDraw = async (game: Awaited<ReturnType<typeof mountCanvasGame>>["game"]) => {
  await act(async () => {
    game.setMode("fragments");
    expect(game.assembly.join(port(0, 0), port(1, 0))).toBe(true);
    expect(game.assembly.join(port(1, 1), port(2, 0))).toBe(true);
    game.refresh();
  });
  await act(async () => game.setMode("draw"));
};

describe("Fragments -> Draw on ChemDraft's editor", () => {
  it("publishes MainWindow's replaceDrawing to the page", async () => {
    await mountCanvasGame();
    expect(typeof markEditorBridge.editor!.replaceDrawing).toBe("function");
  });

  it("draws the Fragments structure on an empty Draw page, and Draw's Undo removes it in one step", async () => {
    const { game } = await mountCanvasGame();
    expect(molecules()).toHaveLength(0);
    // Problem 1 (ethyl acetate): CH3-CH2-O joined in Fragments mode.
    await act(async () => {
      game.setMode("fragments");
      expect(game.assembly.join(port(0, 0), port(1, 0))).toBe(true);
      expect(game.assembly.join(port(1, 1), port(2, 0))).toBe(true);
      game.refresh();
    });
    const assembled = canonicalSmiles(readAssembledGraph(game.assembly.structureGraph()));
    expect(assembled).toBe("CCO");
    await act(async () => game.setMode("draw"));

    expect(molecules()).toHaveLength(1);
    expect(drawnSmiles()).toBe(assembled);
    expect(hidden("carry-notice")).toBe(true);

    await toolbar("btn-undo");
    expect(molecules()).toHaveLength(0);
  });

  it("leaves a drawing alone until 'Replace with Fragments structure', which is one undo step", async () => {
    const { game } = await mountCanvasGame();
    // The player's own drawing: ethene (key 2, then a click on the empty page).
    await key("2");
    await click({ x: 250, y: 250 });
    expect(drawnSmiles()).toBe("C=C");
    const drawing = markEditorBridge.editor!.document;

    await act(async () => {
      game.setMode("fragments");
      expect(game.assembly.join(port(0, 0), port(1, 0))).toBe(true);
      expect(game.assembly.join(port(1, 1), port(2, 0))).toBe(true);
      game.refresh();
    });
    await act(async () => game.setMode("draw"));
    expect(markEditorBridge.editor!.document).toBe(drawing);
    expect(hidden("carry-notice")).toBe(false);
    expect(text("carry-notice-text")).toBe(CARRY_OFFER_NOTICE);

    const replace = document.getElementById("btn-carry-replace") as HTMLButtonElement;
    expect(replace.textContent).toBe("Replace with Fragments structure");
    await act(async () => replace.click());
    expect(molecules()).toHaveLength(1);
    expect(drawnSmiles()).toBe("CCO");
    expect(hidden("carry-notice")).toBe(true);

    await toolbar("btn-undo");
    expect(drawnSmiles()).toBe("C=C");
    expect(molecules()).toEqual(drawing.pages.find(page => page.id === drawing.selection.pageId)!.objects);
  });

  it("never carries onto a page with only a text annotation, and the replacement keeps the text", async () => {
    const { game } = await mountCanvasGame();
    await addText({ x: 300, y: 300 });
    expect(pageTypes()).toEqual(["text"]);
    const annotated = markEditorBridge.editor!.document;

    await assembleEthanolThenDraw(game);
    expect(markEditorBridge.editor!.document).toBe(annotated);
    expect(text("carry-notice-text")).toBe(CARRY_OFFER_NOTICE);

    await act(async () => (document.getElementById("btn-carry-replace") as HTMLButtonElement).click());
    expect(drawnSmiles()).toBe("CCO");
    expect(pageTypes()).toEqual(["text", "molecule"]);
    // One undo step: the molecule goes, the text stays.
    await toolbar("btn-undo");
    expect(pageTypes()).toEqual(["text"]);
  });

  it("replaces only the drawing's molecules: a text annotation beside them stays", async () => {
    const { game } = await mountCanvasGame();
    await key("2");
    await click({ x: 250, y: 250 });
    await addText({ x: 500, y: 600 });
    expect(pageTypes()).toEqual(["molecule", "text"]);

    await assembleEthanolThenDraw(game);
    await act(async () => (document.getElementById("btn-carry-replace") as HTMLButtonElement).click());
    expect(drawnSmiles()).toBe("CCO");
    expect(pageTypes()).toEqual(["text", "molecule"]);
    await toolbar("btn-undo");
    expect(drawnSmiles()).toBe("C=C");
    expect(pageTypes()).toEqual(["molecule", "text"]);
  });

  it("hides the offer when a text annotation is added to the page", async () => {
    const { game } = await mountCanvasGame();
    await key("2");
    await click({ x: 250, y: 250 });
    await assembleEthanolThenDraw(game);
    expect(hidden("carry-notice")).toBe(false);
    const drawn = molecules();

    await addText({ x: 500, y: 600 });
    expect(molecules()).toEqual(drawn);
    expect(hidden("carry-notice")).toBe(true);
  });

  it("offers an assembly carried before when the player has drawn something different since", async () => {
    const { game } = await mountCanvasGame();
    await assembleEthanolThenDraw(game);
    expect(drawnSmiles()).toBe("CCO");
    expect(hidden("carry-notice")).toBe(true);
    // The player starts again with their own drawing; the assembly is unchanged.
    await toolbar("btn-undo");
    await key("2");
    await click({ x: 250, y: 250 });
    expect(drawnSmiles()).toBe("C=C");

    await act(async () => game.setMode("fragments"));
    await act(async () => game.setMode("draw"));
    expect(drawnSmiles()).toBe("C=C");
    expect(text("carry-notice-text")).toBe(CARRY_OFFER_NOTICE);
    await act(async () => (document.getElementById("btn-carry-replace") as HTMLButtonElement).click());
    expect(drawnSmiles()).toBe("CCO");
  });

  it("centres the carried structure in the part of the view the spectrum panel leaves visible (1024 x 600)", async () => {
    const { game } = await mountCanvasGame();
    const layout = markDrawLayout(1024, 600);
    const { editor, spectrum } = layout;
    const host = document.getElementById("draw-editor")!;
    vi.spyOn(host, "getBoundingClientRect").mockReturnValue(new DOMRect(editor.minX, editor.minY, editor.maxX - editor.minX, editor.maxY - editor.minY));
    vi.spyOn(document.getElementById("spectrum-panel")!, "getBoundingClientRect")
      .mockReturnValue(new DOMRect(spectrum.minX, spectrum.minY, spectrum.maxX - spectrum.minX, spectrum.maxY - spectrum.minY));
    await act(async () => window.dispatchEvent(new Event("resize")));
    // The page as mountCanvasGame lays it out (its top left at the client origin).
    const page = document.querySelector<HTMLElement>("#draw-editor .page")!.getBoundingClientRect();
    expect(page.bottom).toBeGreaterThan(spectrum.minY);

    await assembleEthanolThenDraw(game);
    const [carried] = molecules();
    const xs = carried.atoms.map(atom => atom.x);
    const ys = carried.atoms.map(atom => atom.y);
    const middle = game.surface.pageToHost({ x: (Math.min(...xs) + Math.max(...xs)) / 2, y: (Math.min(...ys) + Math.max(...ys)) / 2 })!;
    const client = { x: middle.x + editor.minX, y: middle.y + editor.minY };
    // The visible page above the spectrum panel: x across the page's shown width, y from the header to the panel.
    expect(client.x).toBeCloseTo((Math.max(page.left, editor.minX) + Math.min(page.right, editor.maxX)) / 2, 0);
    expect(client.y).toBeCloseTo((editor.minY + spectrum.minY) / 2, 0);
    for (const atom of carried.atoms) {
      const point = game.surface.pageToHost(atom)!;
      expect(point.y + editor.minY).toBeLessThan(spectrum.minY);
    }
  });
});
