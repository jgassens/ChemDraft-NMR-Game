// @vitest-environment jsdom
/**
 * The real Draw surface's side of Fragments -> Draw (chemdraftSurface.tsx): the edit goes to the editor's
 * replaceDrawing endpoint (markEditorBridge), or is declined when the editor offers none; the structure is
 * centred on the middle of the visible part of the page.
 */
import { act } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { TUTORIAL_SEEN_KEY } from "./tutorial";
import { DRAW_COVER_ATTRIBUTE } from "./drawSurface";
import { markEditorBridge } from "./editorBridge";
import { CARRY_UNDO_LABEL } from "./fragmentsToDraw";
import { emptyGameDocument, nativeMolecule } from "./molecule";
import { molecules, mountCanvasGame, useCanvasTestEnvironment } from "./testCanvas";

vi.hoisted(() => vi.stubEnv("CHEMDRAFT_TOOLBAR_PROFILE", "molecule-drawing"));
vi.mock("@scena/react-ruler", () => ({ default: () => null }));

useCanvasTestEnvironment();
beforeEach(() => window.localStorage.setItem(TUTORIAL_SEEN_KEY, "1"));

const ethane = () => nativeMolecule(emptyGameDocument("x"), "fragments-structure", [
  { id: "a0", element: "C", x: 100, y: 100, formalCharge: 0 }, { id: "a1", element: "C", x: 122, y: 100, formalCharge: 0 }
], [{ id: "b0", fromAtomId: "a0", toAtomId: "a1", order: "single" }]);

describe("the Draw surface's replaceDrawing and viewCentre", () => {
  it("hands the edit to the editor's endpoint, and declines (drawing unchanged) without one", async () => {
    const { game } = await mountCanvasGame();
    const editor = markEditorBridge.editor!;
    const before = editor.document;
    markEditorBridge.editor = { ...editor, replaceDrawing: undefined };
    expect(game.surface.replaceDrawing(ethane(), CARRY_UNDO_LABEL)).toBe(false);
    expect(markEditorBridge.editor.document).toBe(before);
    expect(molecules()).toHaveLength(0);

    const replaceDrawing = vi.fn(() => true);
    markEditorBridge.editor = { ...editor, replaceDrawing };
    const molecule = ethane();
    expect(game.surface.replaceDrawing(molecule, CARRY_UNDO_LABEL)).toBe(true);
    expect(replaceDrawing).toHaveBeenCalledWith(molecule, CARRY_UNDO_LABEL);
  });

  it("gives the middle of the visible part of the page in page units", async () => {
    const { game, scale } = await mountCanvasGame();
    const host = document.getElementById("draw-editor")!;
    vi.spyOn(host, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 400, 300));
    await act(async () => window.dispatchEvent(new Event("resize")));
    const centre = game.surface.viewCentre()!;
    expect(centre.x).toBeCloseTo(200 / scale, 3);
    expect(centre.y).toBeCloseTo(150 / scale, 3);
  });

  it("keeps clear of the page's elements marked as covering Draw's view (the spectrum panel), read when asked", async () => {
    const { game, scale } = await mountCanvasGame();
    const host = document.getElementById("draw-editor")!;
    vi.spyOn(host, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 400, 300));
    await act(async () => window.dispatchEvent(new Event("resize")));
    const panel = document.getElementById("spectrum-panel")!;
    expect(panel.hasAttribute(DRAW_COVER_ATTRIBUTE)).toBe(true);
    const box = vi.spyOn(panel, "getBoundingClientRect").mockReturnValue(new DOMRect(10, 200, 380, 100));
    expect(game.surface.viewCentre()!.y).toBeCloseTo(100 / scale, 3);
    // Measured on each call: the panel moved (or hidden, an empty box) moves the centre with it.
    box.mockReturnValue(new DOMRect(0, 0, 0, 0));
    expect(game.surface.viewCentre()!.y).toBeCloseTo(150 / scale, 3);
    // An element inside the editor is never a cover of its own view.
    const inside = host.querySelector<HTMLElement>(".page")!.appendChild(document.createElement("div"));
    inside.setAttribute(DRAW_COVER_ATTRIBUTE, "");
    vi.spyOn(inside, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 400, 150));
    expect(game.surface.viewCentre()!.y).toBeCloseTo(150 / scale, 3);
  });
});
