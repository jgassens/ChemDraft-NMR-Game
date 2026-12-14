// @vitest-environment jsdom
/**
 * Draw mode's canvas is ChemDraft's own editor (MainWindow in the game configuration), driven here only
 * through real DOM events: Mark's toolbar buttons select ChemDraft's tools, and pointer and key events on
 * the canvas go through ChemDraft's own handlers. The page reads the canvas document as the classic game
 * reads a drawing.
 */
import { act } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { TUTORIAL_SEEN_KEY } from "./tutorial";
import * as OCL from "openchemlib";
import type { MoleculeObject } from "@chemdraft/chem-core";
import { renderedDoubleBondSide } from "@chemdraft/layout-engine";
import { markEditorBridge } from "./editorBridge";
import { readDrawing, type Point } from "./molecule";
import {
  activeTool, click, drag, hover, insideBox, key, markDrawLayout, molecules, mountCanvasGame, placePage,
  toolbar, typeLabel, useCanvasTestEnvironment, text
} from "./testCanvas";

vi.hoisted(() => vi.stubEnv("CHEMDRAFT_TOOLBAR_PROFILE", "molecule-drawing"));
vi.mock("@scena/react-ruler", () => ({ default: () => null }));

useCanvasTestEnvironment();
beforeEach(() => window.localStorage.setItem(TUTORIAL_SEEN_KEY, "1"));

const drawing = () => readDrawing(markEditorBridge.editor!.document);
const formula = () => drawing().molecule.getMolecularFormula().formula;
const midpoint = (molecule: MoleculeObject, bondIndex: number): Point => {
  const bond = molecule.bonds[bondIndex];
  const a = molecule.atoms.find(atom => atom.id === bond.fromAtomId)!;
  const b = molecule.atoms.find(atom => atom.id === bond.toAtomId)!;
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
};
/** Ring sizes of the drawing, as OpenChemLib reads the page. */
function rings(): number[] {
  const molecule = drawing().molecule;
  molecule.ensureHelperArrays(OCL.Molecule.cHelperRings);
  const set = molecule.getRingSet();
  return Array.from({ length: set.getSize() }, (_, index) => set.getRingSize(index));
}
/** The touch test's taps, client points at 375 x 812: on the open canvas by the class-derived layout. */
const NARROW_CANVAS_TAPS: readonly Point[] = [{ x: 200, y: 200 }, { x: 290, y: 420 }];
const sameAs = (smiles: string) => drawing().molecule.getIDCode() === OCL.Molecule.fromSmiles(smiles).getIDCode();

/** A benzene ring placed with Mark's ring button on the empty canvas. */
async function benzene(at: Point = { x: 260, y: 260 }): Promise<MoleculeObject> {
  await toolbar("ring-6");
  await click(at);
  const [ring] = molecules();
  expect(ring.atoms).toHaveLength(6);
  return ring;
}

describe("Draw mode on ChemDraft's canvas", () => {
  it("runs ChemDraft's editor with none of its chrome: no menus, tabs, rulers, status row, tool card or classic layout", async () => {
    await mountCanvasGame();
    const host = document.getElementById("draw-editor")!;
    const shell = host.querySelector("main.app-shell.game-shell");
    expect(shell).toBeTruthy();
    for (const selector of ['[role="menubar"]', ".document-tab-strip", ".ruler-top", ".ruler-left", "[data-status-row]", "[data-build-stamp]",
      ".sm-header", ".sm-dock", ".sm-workspace-hint", "dialog[open]"]) {
      expect(document.querySelector(selector), selector).toBeNull();
    }
    // ChemDraft's tool card still renders (its element bar's actions are Mark's element buttons), never shown.
    const palette = host.querySelector<HTMLElement>(".web-floating-palette")!;
    expect(palette).toBeTruthy();
    expect(getComputedStyle(palette).display).toBe("none");
    // The drawing surface is transparent over his grid canvas: no page sheet, no border.
    const page = host.querySelector<HTMLElement>(".page")!;
    expect(getComputedStyle(page).backgroundColor).toBe("rgba(0, 0, 0, 0)");
    expect(getComputedStyle(page).borderTopColor).toBe("rgba(0, 0, 0, 0)");
    const pane = host.querySelector<HTMLElement>(".sm-pane")!;
    expect(getComputedStyle(pane).borderTopWidth).toBe("0px");
    expect(getComputedStyle(pane).backgroundColor).toBe("rgba(0, 0, 0, 0)");
    // His toolbar, the mode switch and the spectrum panel are the page's.
    for (const id of ["draw-toolbar", "mode-switch", "spectrum-panel", "draw-canvas"]) expect(document.getElementById(id), id).toBeTruthy();
    expect(document.getElementById("draw-canvas")!.classList.contains("pointer-events-none")).toBe(true);
    // A right-click opens no ChemDraft context menu.
    const menu = new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 200, clientY: 200 });
    await act(async () => page.dispatchEvent(menu));
    expect(menu.defaultPrevented).toBe(true);
    expect(document.querySelector(".object-context-menu")).toBeNull();
  });

  it("makes Mark's toolbar buttons select ChemDraft's own tools and arm its element, and shows the active one", async () => {
    await mountCanvasGame();
    const pressed = () => [...document.querySelectorAll<HTMLElement>("#draw-toolbar .tool-btn[aria-pressed='true']")].map(button => button.dataset.tool);
    expect(activeTool()).toBe("tool.bond");
    expect(pressed()).toEqual(["bond-1"]);
    for (const [tool, command] of [["bond-2", "tool.doubleBond"], ["bond-3", "tool.tripleBond"], ["ring-6", "tool.benzene"], ["erase", "tool.eraser"], ["bond-1", "tool.bond"]]) {
      await toolbar(tool);
      expect(activeTool(), tool).toBe(command);
      expect(pressed(), tool).toEqual([tool]);
      expect(markEditorBridge.elementBar!.element).toBeNull();
    }
    for (const element of ["C", "O", "N", "Cl", "Br", "F"]) {
      await toolbar("erase");
      await toolbar(`atom-${element}`);
      expect(markEditorBridge.elementBar!.element, element).toBe(element);
      // The armed element applies to a clicked atom; ChemDraft's bond tool takes every other click.
      expect(activeTool(), element).toBe("tool.bond");
      expect(pressed(), element).toEqual([`atom-${element}`]);
    }
    await toolbar("bond-2");
    expect(markEditorBridge.elementBar!.element).toBeNull();
    expect(activeTool()).toBe("tool.doubleBond");
    // A tool chosen with ChemDraft's own key shows too: T is ChemDraft's text tool, which he has no button for.
    await key("t");
    expect(activeTool()).toBe("tool.text");
    expect(pressed()).toEqual([]);
  });

  it("places the benzene template as ChemDraft does: fused onto a ring bond (naphthalene), at an atom, and a phenyl by the a key", async () => {
    await mountCanvasGame();
    let ring = await benzene();
    await click(midpoint(ring, 0), ring.id);
    expect(molecules()).toHaveLength(1);
    expect(formula()).toBe("C10H8");
    expect(rings().sort()).toEqual([6, 6]);
    expect(sameAs("c1ccc2ccccc2c1")).toBe(true);
    expect(text("drawn-formula")).toBe("C10H8");

    // On a chain atom the ring attaches there: ethane's end carbon becomes a ring carbon (toluene).
    await toolbar("btn-clear");
    expect(molecules()).toHaveLength(0);
    await toolbar("bond-1");
    await click({ x: 250, y: 250 });
    const [ethane] = molecules();
    await toolbar("ring-6");
    await click(ethane.atoms[1], ethane.id);
    expect(sameAs("Cc1ccccc1")).toBe(true);

    // On a ring atom ChemDraft's template tool attaches spiro (it always does at an atom): one shared atom.
    await toolbar("btn-clear");
    ring = await benzene();
    await click(ring.atoms[0], ring.id);
    expect(molecules()).toHaveLength(1);
    expect(molecules()[0].atoms).toHaveLength(11);
    expect(rings()).toHaveLength(2);

    // ChemDraft's hover key a attaches a benzene ring to the hovered atom by a bond: biphenyl.
    await toolbar("btn-clear");
    ring = await benzene();
    await hover(ring.atoms[0], ring.id);
    expect((await key("a")).defaultPrevented).toBe(true);
    expect(formula()).toBe("C12H10");
    expect(sameAs("c1ccc(cc1)-c1ccccc1")).toBe(true);
    expect(text("drawn-formula")).toBe("C12H10");
  });

  it("draws with ChemDraft's bond tool: a click, a sprout from an atom, a drag, click-to-cycle bond orders, and undo", async () => {
    await mountCanvasGame();
    await click({ x: 250, y: 250 });
    expect(formula()).toBe("C2H6");
    let [chain] = molecules();
    await click(chain.atoms[1], chain.id);
    expect(formula()).toBe("C3H8");
    [chain] = molecules();
    // A drag from an atom to empty canvas adds a bond there.
    const end = chain.atoms[2];
    await drag(end, { x: end.x + 40, y: end.y + 30 }, { from: chain.id });
    expect(formula()).toBe("C4H10");
    [chain] = molecules();
    // ChemDraft's click on a bond cycles single, double, triple.
    await click(midpoint(chain, 0), chain.id);
    expect(molecules()[0].bonds[0].order).toBe("double");
    await click(midpoint(chain, 0), chain.id);
    expect(molecules()[0].bonds[0].order).toBe("triple");
    // Mark's Undo is ChemDraft's undo, one edit at a time.
    await toolbar("btn-undo");
    expect(molecules()[0].bonds[0].order).toBe("double");
    // ChemDraft's own Cmd+Z reaches the editor through Mark's page.
    await key("z", { metaKey: true });
    expect(molecules()[0].bonds[0].order).toBe("single");
    expect(text("drawn-formula")).toBe("C4H10");
  });

  it("drags a chain with ChemDraft's chain tool (its own key) and erases with Mark's eraser", async () => {
    await mountCanvasGame();
    await hover({ x: 600, y: 600 });
    await key("X", { shiftKey: true });
    expect(activeTool()).toBe("tool.chain");
    await drag({ x: 200, y: 300 }, { x: 330, y: 300 });
    const carbons = molecules()[0]?.atoms.length ?? 0;
    expect(carbons).toBeGreaterThanOrEqual(4);
    expect(formula()).toBe(`C${carbons}H${2 * carbons + 2}`);
    await toolbar("erase");
    const [chain] = molecules();
    const tip = chain.atoms.find(atom => chain.bonds.filter(bond => bond.fromAtomId === atom.id || bond.toAtomId === atom.id).length === 1)!;
    await click(tip, chain.id);
    expect(molecules()[0].atoms).toHaveLength(carbons - 1);
  });

  it("types an atom label and an abbreviation with ChemDraft's label editor", async () => {
    await mountCanvasGame();
    await click({ x: 250, y: 250 });
    const [ethane] = molecules();
    await hover({ x: 600, y: 600 });
    await key("t");
    expect(activeTool()).toBe("tool.text");
    await click(ethane.atoms[1], ethane.id);
    expect(document.activeElement?.getAttribute("data-atom-label-editor")).toBe("true");
    await typeLabel("OMe");
    expect(molecules()[0].atoms.map(atom => atom.element)).toEqual(["C", "OMe"]);
    // The abbreviation is read as its structure: dimethyl ether.
    expect(formula()).toBe("C2H6O");
    expect(sameAs("COC")).toBe(true);
    expect(text("drawn-formula")).toBe("C2H6O");
  });

  it("changes a hovered atom's element with ChemDraft's hover keys, not swallowed by Mark's page", async () => {
    await mountCanvasGame();
    await click({ x: 250, y: 250 });
    let [ethane] = molecules();
    await hover(ethane.atoms[1], ethane.id);
    const o = await key("o");
    expect(o.defaultPrevented).toBe(true);
    expect(molecules()[0].atoms[1].element).toBe("O");
    expect(sameAs("CO")).toBe(true);
    [ethane] = molecules();
    for (const [letter, element] of [["n", "N"], ["s", "S"], ["f", "F"], ["l", "Cl"], ["b", "Br"], ["i", "I"], ["c", "C"]]) {
      await hover(ethane.atoms[1], ethane.id);
      await key(letter);
      expect(molecules()[0].atoms[1].element, letter).toBe(element);
    }
    expect(text("drawn-formula")).toBe("C2H6");
  });

  it("keeps every key from the hidden editor in Fragments mode, and keeps the drawing for Draw mode", async () => {
    const { game } = await mountCanvasGame();
    await click({ x: 250, y: 250 });
    const [ethane] = molecules();
    await hover(ethane.atoms[1], ethane.id);
    await act(async () => game.setMode("fragments"));
    expect(document.getElementById("draw-editor")!.classList.contains("mark-editor-inactive")).toBe(true);
    expect(getComputedStyle(document.getElementById("draw-editor")!).visibility).toBe("hidden");
    const before = markEditorBridge.editor!.document;
    await key("o");
    await key("z", { metaKey: true });
    await key("Delete");
    expect(markEditorBridge.editor!.document).toBe(before);
    await act(async () => game.setMode("draw"));
    expect(document.getElementById("draw-editor")!.classList.contains("mark-editor-inactive")).toBe(false);
    expect(formula()).toBe("C2H6");
    expect(text("drawn-formula")).toBe("C2H6");
  });

  it("applies Mark's element buttons to the atom clicked, clears with Clear, and starts each problem on an empty canvas", async () => {
    const { game } = await mountCanvasGame();
    await click({ x: 250, y: 250 });
    const [ethane] = molecules();
    await toolbar("atom-O");
    await click(ethane.atoms[1], ethane.id);
    expect(sameAs("CO")).toBe(true);
    await toolbar("atom-Cl");
    await click(ethane.atoms[0], ethane.id);
    expect(molecules()[0].atoms.map(atom => atom.element)).toEqual(["Cl", "O"]);
    await toolbar("btn-clear");
    expect(molecules()).toHaveLength(0);
    expect(text("match-text")).toBe("Ready");
    await toolbar("btn-undo");
    expect(molecules()).toHaveLength(1);
    await act(async () => game.loadProblem(1, 0));
    expect(molecules()).toHaveLength(0);
    expect(text("problem-counter")).toBe("Problem 2 / 12");
  });

  it("solves a puzzle drawn on the canvas: Ethyl Acetate, read as the classic game reads it", async () => {
    await mountCanvasGame();
    // C-C, then sprouts: C-C-O-C(-C)=O.
    await click({ x: 250, y: 250 });
    const grow = async (index: number) => {
      const [chain] = molecules();
      await click(chain.atoms[index], chain.id);
    };
    await grow(1);
    await grow(2);
    await grow(3);
    await grow(3);
    let [chain] = molecules();
    expect(formula()).toBe("C6H14");
    const degree = (id: string) => chain.bonds.filter(bond => bond.fromAtomId === id || bond.toAtomId === id).length;
    expect(degree(chain.atoms[3].id)).toBe(3);
    await toolbar("atom-O");
    await click(chain.atoms[2], chain.id);
    await click(chain.atoms[5], chain.id);
    [chain] = molecules();
    const carbonyl = chain.bonds.findIndex(bond => [bond.fromAtomId, bond.toAtomId].includes(chain.atoms[5].id));
    await toolbar("bond-2");
    await click(midpoint(chain, carbonyl), chain.id);
    expect(sameAs("CCOC(C)=O")).toBe(true);
    expect(text("match-text")).toBe("Matched!");
    expect(text("remaining-formula-display")).toBe("All atoms placed ✓");
  });

  it("draws a ketone's C=O centred when the C=C drawn first is relabelled O; a ring's C=C stays one-sided", async () => {
    await mountCanvasGame();
    await click({ x: 250, y: 250 });
    let [chain] = molecules();
    await click(chain.atoms[1], chain.id);
    [chain] = molecules();
    const centre = chain.atoms.find(atom => chain.bonds.filter(bond => bond.fromAtomId === atom.id || bond.toAtomId === atom.id).length === 2)!;
    await click(centre, chain.id);
    [chain] = molecules();
    const leafBond = chain.bonds.findIndex(bond => [bond.fromAtomId, bond.toAtomId].includes(centre.id));
    const leafId = [chain.bonds[leafBond].fromAtomId, chain.bonds[leafBond].toAtomId].find(id => id !== centre.id)!;
    await toolbar("bond-2");
    await click(midpoint(chain, leafBond), chain.id);
    [chain] = molecules();
    expect(renderedDoubleBondSide(chain, chain.bonds[leafBond])).not.toBe("center");
    await hover(chain.atoms.find(atom => atom.id === leafId)!, chain.id);
    await key("o");
    expect(sameAs("CC(C)=O")).toBe(true);
    [chain] = molecules();
    expect(renderedDoubleBondSide(chain, chain.bonds[leafBond])).toBe("center");
    // On the canvas: two strokes of one length, either side of the bond axis.
    const strokes = [...document.querySelectorAll<SVGLineElement>(`#draw-editor line.native-bond-line[data-bond-id="${chain.bonds[leafBond].id}"]`)];
    expect(strokes).toHaveLength(2);
    const length = (line: SVGLineElement) => Math.hypot(Number(line.getAttribute("x2")) - Number(line.getAttribute("x1")),
      Number(line.getAttribute("y2")) - Number(line.getAttribute("y1")));
    expect(length(strokes[0])).toBeCloseTo(length(strokes[1]), 6);
    expect(strokes.every(line => line.getAttribute("data-double-bond-side") === "center")).toBe(true);

    await toolbar("btn-clear");
    const ring = await benzene();
    const doubles = ring.bonds.filter(bond => bond.order === "double");
    expect(doubles.length).toBe(3);
    for (const bond of doubles) expect(renderedDoubleBondSide(ring, bond)).not.toBe("center");
  });

  it("pins Draw mode's positioning classes at 375 x 812: open canvas between the toolbar and the spectrum panel (from the markup, not a browser layout)", () => {
    const layout = markDrawLayout(375, 812);
    // His v17.7 classes: a 52 px header (h-13); the panel left-3 right-3 bottom-3 h-[290px] (no sm: at 375 px).
    expect(layout.editor).toEqual({ minX: 0, minY: 52, maxX: 375, maxY: 812 });
    expect(layout.spectrum).toEqual({ minX: 12, minY: 510, maxX: 363, maxY: 800 });
    // At 640 px his sm:h-[315px] applies.
    expect(markDrawLayout(640, 900).spectrum.minY).toBe(900 - 12 - 315);
    // The touch test's taps are on the editor's canvas and under none of the overlays, as these classes place them.
    for (const point of NARROW_CANVAS_TAPS) {
      expect(insideBox(layout.editor, point), JSON.stringify(point)).toBe(true);
      for (const overlay of [layout.spectrum, layout.toolbar, layout.modeSwitch]) expect(insideBox(overlay, point), JSON.stringify(point)).toBe(false);
    }
  });

  it("draws with touch pointer events on a 375 x 812 window, the page placed below the header (jsdom: no layout or hit-testing)", async () => {
    vi.stubGlobal("innerWidth", 375);
    vi.stubGlobal("innerHeight", 812);
    await act(async () => window.dispatchEvent(new Event("resize")));
    const { scale } = await mountCanvasGame();
    // The page's rectangle starts below the 52 px header, so client and page points differ, as on a phone.
    // Each event goes to the element named here; whether a real phone routes a tap there is not tested.
    const origin = { x: 0, y: markDrawLayout(375, 812).editor.minY };
    placePage(origin);
    const pagePoint = (client: Point) => ({ x: (client.x - origin.x) / scale, y: (client.y - origin.y) / scale });
    const [first, ring] = NARROW_CANVAS_TAPS;
    await click(pagePoint(first), undefined, "touch");
    expect(formula()).toBe("C2H6");
    const [ethane] = molecules();
    await click(ethane.atoms[1], ethane.id, "touch");
    expect(formula()).toBe("C3H8");
    await toolbar("ring-6");
    await click(pagePoint(ring), undefined, "touch");
    expect(molecules()).toHaveLength(2);
    expect(document.getElementById("draw-toolbar")!.classList.contains("hidden")).toBe(false);
  });
});
