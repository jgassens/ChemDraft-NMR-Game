// @vitest-environment jsdom
/**
 * Draw mode as Mark Elliott's page had it: it starts at his drawing size (DRAWING_ZOOM, a default bond about
 * 38 px on screen) rather than the classic game's 120%, and his keys 1, 2, 3 and E pick the bond tools and the
 * eraser in place of ChemDraft's bindings for those keys, never while a text field has the keyboard. Driven
 * through real DOM events on ChemDraft's editor (testCanvas.tsx).
 */
import { act } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { TUTORIAL_SEEN_KEY } from "./tutorial";
import { DOM_COMMAND_EVENT } from "../../window-manager";
import { markEditorBridge } from "./editorBridge";
import { DRAWING_ZOOM, readDrawing } from "./molecule";
import {
  activeTool, click, hover, key, molecules, mountCanvasGame, toolbar, typeKeys, typeLabel, useCanvasTestEnvironment
} from "./testCanvas";

vi.hoisted(() => vi.stubEnv("CHEMDRAFT_TOOLBAR_PROFILE", "molecule-drawing"));
vi.mock("@scena/react-ruler", () => ({ default: () => null }));

useCanvasTestEnvironment();
beforeEach(() => window.localStorage.setItem(TUTORIAL_SEEN_KEY, "1"));

const formula = () => readDrawing(markEditorBridge.editor!.document).molecule.getMolecularFormula().formula;
const pageScale = () => Number(document.querySelector<HTMLElement>("#draw-editor .page-stage")!.style.getPropertyValue("--page-scale"));
const pressed = () => [...document.querySelectorAll<HTMLElement>("#draw-toolbar .tool-btn[aria-pressed='true']")].map(button => button.dataset.tool);
const title = (tool: string) => document.querySelector(`#draw-toolbar [data-tool="${tool}"]`)!.getAttribute("title");

describe("Draw mode starts at Mark's drawing size", () => {
  it("opens at DRAWING_ZOOM, so a drawn bond is about 38 px on screen, and a new problem restores it", async () => {
    const { scale } = await mountCanvasGame();
    expect(DRAWING_ZOOM).toBe(1.75);
    expect(scale).toBe(DRAWING_ZOOM);
    await click({ x: 250, y: 250 });
    const [ethane] = molecules();
    const [a, b] = ethane.atoms;
    const onScreen = Math.hypot(b.x - a.x, b.y - a.y) * pageScale();
    expect(onScreen).toBeGreaterThan(37);
    expect(onScreen).toBeLessThan(40);

    // The player's own zoom holds until the next problem, which starts at his size again.
    await act(async () => window.dispatchEvent(new CustomEvent(DOM_COMMAND_EVENT, { detail: { commandId: "view.zoomIn" } })));
    expect(pageScale()).toBeGreaterThan(DRAWING_ZOOM);
    await act(async () => document.getElementById("btn-next-problem")!.click());
    expect(pageScale()).toBe(DRAWING_ZOOM);
  });
});

describe("Mark's tool keys in Draw mode", () => {
  it("shows the keys on his toolbar's tooltips", async () => {
    await mountCanvasGame();
    expect(title("bond-1")).toBe("Single Bond (1)");
    expect(title("bond-2")).toBe("Double Bond (2)");
    expect(title("bond-3")).toBe("Triple Bond (3)");
    expect(title("erase")).toBe("Erase Atom or Bond (E)");
  });

  it("selects the bond tools with 1, 2, 3 and the eraser with e or E, and draws with the tool chosen", async () => {
    await mountCanvasGame();
    for (const [name, init, command, tool] of [
      ["2", {}, "tool.doubleBond", "bond-2"], ["3", {}, "tool.tripleBond", "bond-3"], ["e", {}, "tool.eraser", "erase"],
      ["1", {}, "tool.bond", "bond-1"], ["E", { shiftKey: true }, "tool.eraser", "erase"]
    ] as const) {
      const event = await key(name, init);
      expect(event.defaultPrevented, name).toBe(true);
      expect(activeTool(), name).toBe(command);
      expect(pressed(), name).toEqual([tool]);
    }
    await key("2");
    await click({ x: 250, y: 250 });
    expect(molecules()[0].bonds.map(bond => bond.order)).toEqual(["double"]);
    expect(formula()).toBe("C2H4");
    // E then a click on an atom erases it, as his eraser button does.
    await key("e");
    const [ethene] = molecules();
    await click(ethene.atoms[1], ethene.id);
    expect(molecules().flatMap(molecule => molecule.bonds)).toHaveLength(0);
  });

  it("replaces ChemDraft's hover meanings of 1, 2, 3 and E: over an atom or a bond they only pick the tool", async () => {
    await mountCanvasGame();
    await click({ x: 250, y: 250 });
    const [ethane] = molecules();
    const document_ = markEditorBridge.editor!.document;
    // ChemDraft: 1 grows a bond, 2 a C=O, 3 a benzene ring, e an Et label over a hovered atom.
    for (const [name, command] of [["1", "tool.bond"], ["2", "tool.doubleBond"], ["3", "tool.tripleBond"], ["e", "tool.eraser"]] as const) {
      await hover(ethane.atoms[1], ethane.id);
      await key(name);
      expect(activeTool(), name).toBe(command);
      expect(markEditorBridge.editor!.document, name).toBe(document_);
    }
    // ChemDraft: 2 and 3 over a hovered bond set its order.
    const middle = { x: (ethane.atoms[0].x + ethane.atoms[1].x) / 2, y: (ethane.atoms[0].y + ethane.atoms[1].y) / 2 };
    for (const name of ["2", "3"]) {
      await hover(middle, ethane.id);
      await key(name);
      expect(molecules()[0].bonds[0].order, name).toBe("single");
    }
    expect(formula()).toBe("C2H6");
  });

  it("leaves the keys with modifiers, and the hover element letters, to ChemDraft", async () => {
    await mountCanvasGame();
    await key("3");
    for (const init of [{ metaKey: true }, { ctrlKey: true }, { altKey: true }]) {
      const event = await key("1", init);
      expect(event.defaultPrevented, JSON.stringify(init)).toBe(false);
      expect(activeTool(), JSON.stringify(init)).toBe("tool.tripleBond");
    }
    await key("1");
    await click({ x: 250, y: 250 });
    const [ethane] = molecules();
    for (const [letter, element] of [["o", "O"], ["n", "N"], ["s", "S"]]) {
      await hover(ethane.atoms[1], ethane.id);
      await key(letter);
      expect(molecules()[0].atoms[1].element, letter).toBe(element);
    }
    expect(activeTool()).toBe("tool.bond");
  });

  it("never fires while typing in ChemDraft's label editor or a field of the page", async () => {
    await mountCanvasGame();
    await click({ x: 250, y: 250 });
    const [ethane] = molecules();
    await hover({ x: 600, y: 600 });
    await key("t");
    await click(ethane.atoms[1], ethane.id);
    expect(document.activeElement?.getAttribute("data-atom-label-editor")).toBe("true");
    // A label with a 2 and an e in it: both are typed into the label, and the tool stays the text tool.
    await typeKeys("CO2");
    expect((document.activeElement as HTMLInputElement).value).toBe("CO2");
    expect(activeTool()).toBe("tool.text");
    await typeLabel("Me");
    expect(molecules()[0].atoms.map(atom => atom.element)).toEqual(["C", "CO2Me"]);
    expect(activeTool()).toBe("tool.text");

    // His level select (a form field) keeps its own keys too.
    const select = document.getElementById("level-select") as HTMLSelectElement;
    select.focus();
    for (const name of ["1", "2", "3", "e"]) {
      const event = await key(name);
      expect(event.defaultPrevented, name).toBe(false);
      expect(activeTool(), name).toBe("tool.text");
    }
  });
});
