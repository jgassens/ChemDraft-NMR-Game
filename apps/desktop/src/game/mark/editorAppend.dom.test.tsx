// @vitest-environment jsdom
/**
 * The problem-set builder's append on ChemDraft's real editor (createChemDraftSurface: MainWindow in the game
 * configuration): molecules added beside the drawing as one undoable edit, with fresh object ids, placed clear
 * of what is there, selected, and with their chemistry exactly as given; a refused append changes nothing.
 * Also the surface's initialDocument and windowPaste options, and the pure placement (placeClearOf).
 */
import { act } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { applyPatch, createEmptyDocument, type ChemDraftDocument, type MoleculeAtom, type MoleculeBond, type MoleculeObject } from "@chemdraft/chem-core";
import { documentObjectInteractionBounds } from "../../documentWorkflow";
import { activeMoleculePage } from "../../plugins/selectionSnapshot";
import { DOM_COMMAND_EVENT } from "../../window-manager";
import { createChemDraftSurface, type ChemDraftSurfaceOptions } from "./chemdraftSurface";
import { placeClearOf, type EditorSurface, type PageBox } from "./drawSurface";
import { canonicalSmiles } from "./fragmentsToDraw";
import { emptyGameDocument, nativeMolecule, pageMolecules, readDrawing } from "./molecule";
import { useCanvasTestEnvironment } from "./testCanvas";

vi.hoisted(() => vi.stubEnv("CHEMDRAFT_TOOLBAR_PROFILE", "molecule-drawing"));
vi.mock("@scena/react-ruler", () => ({ default: () => null }));

useCanvasTestEnvironment();

let surface: EditorSurface | undefined;
afterEach(async () => {
  const mounted = surface;
  surface = undefined;
  await act(async () => mounted?.dispose());
});

/** Mount the editor on a bare host, as the builder page does, and wait until it takes actions. */
async function mountSurface(options: ChemDraftSurfaceOptions = {}): Promise<EditorSurface> {
  const host = document.createElement("div");
  host.id = "builder-editor";
  document.body.append(host);
  await act(async () => {
    surface = createChemDraftSurface(host, {
      ...options, mainWindowProps: { shortcutPlatform: "macos", tourMode: "suppress", ...options.mainWindowProps }
    });
  });
  for (let wait = 0; wait < 600 && !surface!.ready; wait++) {
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 50)); });
  }
  expect(surface!.ready, "ChemDraft's editor loaded").toBe(true);
  return surface!;
}

const atom = (id: string, element: string, x: number, y: number, extra: Partial<MoleculeAtom> = {}): MoleculeAtom =>
  ({ id, element, x, y, formalCharge: 0, ...extra });
const bond = (id: string, from: string, to: string, order: MoleculeBond["order"] = "single", extra: Partial<MoleculeBond> = {}): MoleculeBond =>
  ({ id, fromAtomId: from, toAtomId: to, order, ...extra });

/** Ethanol at (x, y), as a molecule of `doc`'s style. */
const ethanol = (doc: ChemDraftDocument, id: string, x = 300, y = 300) => nativeMolecule(doc, id,
  [atom("a1", "C", x, y), atom("a2", "C", x + 19, y - 11), atom("a3", "O", x + 38, y)],
  [bond("b1", "a1", "a2"), bond("b2", "a2", "a3")]);
/** Methyl acetate with a 13C methyl: [13CH3]C(=O)OC. */
const labelledEster = (doc: ChemDraftDocument, id: string) => nativeMolecule(doc, id,
  [atom("a1", "C", 300, 300, { isotope: 13 }), atom("a2", "C", 319, 289), atom("a3", "O", 319, 267),
    atom("a4", "O", 338, 300), atom("a5", "C", 357, 289)],
  [bond("b1", "a1", "a2"), bond("b2", "a2", "a3", "double"), bond("b3", "a2", "a4"), bond("b4", "a4", "a5")]);
/** Tetramethylammonium: C[N+](C)(C)C. */
const tetramethylammonium = (doc: ChemDraftDocument, id: string) => nativeMolecule(doc, id,
  [atom("n", "N", 300, 300, { formalCharge: 1 }), atom("c1", "C", 300, 278), atom("c2", "C", 322, 300),
    atom("c3", "C", 300, 322), atom("c4", "C", 278, 300)],
  [bond("b1", "n", "c1"), bond("b2", "n", "c2"), bond("b3", "n", "c3"), bond("b4", "n", "c4")]);
/** Butan-2-ol with its configuration stated by a wedge on C2-CH3. */
const wedgedButanol = (doc: ChemDraftDocument, id: string) => nativeMolecule(doc, id,
  [atom("a1", "C", 281, 289), atom("a2", "C", 300, 300), atom("a3", "O", 300, 322), atom("a4", "C", 319, 289),
    atom("a5", "C", 338, 300)],
  [bond("b1", "a2", "a1", "single", { display: { bondStyle: "wedge" } }), bond("b2", "a2", "a3"), bond("b3", "a2", "a4"),
    bond("b4", "a4", "a5")]);

/** OpenChemLib's canonical SMILES of one molecule read on its own, as the game reads a drawing. */
const smilesOf = (molecule: MoleculeObject) => canonicalSmiles(readDrawing(
  applyPatch(emptyGameDocument("append-read"), { op: "addObject", pageId: "append-read-page", object: molecule })));

const pageObjects = (doc: ChemDraftDocument | undefined) => activeMoleculePage(doc!)?.objects ?? [];
const command = async (commandId: string) => {
  await act(async () => { window.dispatchEvent(new CustomEvent(DOM_COMMAND_EVENT, { detail: { commandId } })); });
};
const append = async (target: EditorSurface, source: Parameters<EditorSurface["appendDrawing"]>[0], label = "Add Structures") => {
  let result: ReturnType<EditorSurface["appendDrawing"]> | undefined;
  await act(async () => { result = target.appendDrawing(source, label); });
  return result!;
};
const overlaps = (a: PageBox, b: PageBox) =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

describe("appendDrawing on ChemDraft's editor", () => {
  it("adds a molecule to an empty page as one undo entry, selected; Undo and Redo take it out and back", async () => {
    const editor = await mountSurface();
    const result = await append(editor, [ethanol(editor.document!, "mol-1")]);
    expect(result).toEqual({ appended: true, objectIds: [expect.any(String)], warnings: [] });
    if (!result.appended) return;
    expect(pageMolecules(editor.document!).map(molecule => molecule.id)).toEqual(result.objectIds);
    expect(editor.document!.selection.objectIds).toEqual(result.objectIds);
    expect(smilesOf(pageMolecules(editor.document!)[0]!)).toBe("CCO");
    const appended = editor.document;

    await act(async () => editor.undo());
    expect(pageMolecules(editor.document!)).toHaveLength(0);
    await command("edit.redo");
    expect(pageMolecules(editor.document!).map(molecule => molecule.id)).toEqual(result.objectIds);
    expect(pageObjects(editor.document)).toEqual(pageObjects(appended));
  });

  it("keeps the drawing, gives every copy a fresh id and places each import clear of everything on the page", async () => {
    const editor = await mountSurface();
    const doc = editor.document!;
    const first = await append(editor, [ethanol(doc, "mol-1")]);
    expect(first.appended).toBe(true);
    const afterFirst = pageObjects(editor.document);

    // A two-page file whose molecules reuse the ids (and the place) of what is drawn.
    const empty = createEmptyDocument();
    const file: ChemDraftDocument = { ...empty, pages: [
      { ...empty.pages[0]!, id: "p1", objects: [ethanol(doc, "mol-1"), tetramethylammonium(doc, "mol-2")] },
      { ...empty.pages[0]!, id: "p2", objects: [ethanol(doc, "mol-1")] }
    ] };
    const second = await append(editor, file, "Add File");
    expect(second.appended).toBe(true);
    if (!second.appended) return;
    const objects = pageObjects(editor.document);
    expect(objects).toHaveLength(4);
    expect(new Set(objects.map(object => object.id)).size).toBe(4);
    expect(objects.slice(0, 1)).toEqual(afterFirst);
    expect(second.objectIds).toHaveLength(3);
    expect(second.objectIds.some(id => afterFirst.some(object => object.id === id))).toBe(false);
    expect(editor.document!.selection.objectIds).toEqual(second.objectIds);

    // Clear of what was drawn, and the two pages' blocks clear of each other.
    const bounds = (id: string) => documentObjectInteractionBounds(objects.find(object => object.id === id)!, objects);
    const firstBox = bounds(afterFirst[0]!.id);
    for (const id of second.objectIds) expect(overlaps(bounds(id), firstBox), id).toBe(false);
    expect(overlaps(bounds(second.objectIds[2]!), bounds(second.objectIds[0]!))).toBe(false);
    expect(overlaps(bounds(second.objectIds[2]!), bounds(second.objectIds[1]!))).toBe(false);
    // Everything on the page.
    const page = activeMoleculePage(editor.document!)!;
    for (const object of objects) {
      const box = bounds(object.id);
      expect(box.x >= 0 && box.y >= 0 && box.x + box.width <= page.width && box.y + box.height <= page.height, object.id).toBe(true);
    }

    // One undo entry for the whole file.
    await act(async () => editor.undo());
    expect(pageObjects(editor.document)).toEqual(afterFirst);
  });

  it("adds the same molecule twice as two molecules", async () => {
    const editor = await mountSurface();
    const molecule = ethanol(editor.document!, "mol-1");
    const first = await append(editor, [molecule]);
    const second = await append(editor, [molecule]);
    expect(first.appended && second.appended).toBe(true);
    const ids = pageMolecules(editor.document!).map(object => object.id);
    expect(ids).toHaveLength(2);
    expect(new Set(ids).size).toBe(2);
  });

  it("keeps isotopes, charges and wedges exactly", async () => {
    const editor = await mountSurface();
    const doc = editor.document!;
    const sources = [labelledEster(doc, "ester"), tetramethylammonium(doc, "quat"), wedgedButanol(doc, "butanol")];
    const expected = sources.map(smilesOf);
    expect(expected[2]).toMatch(/@/);
    const result = await append(editor, sources);
    expect(result.appended).toBe(true);
    if (!result.appended) return;
    const added = result.objectIds.map(id => pageMolecules(editor.document!).find(molecule => molecule.id === id)!);
    expect(added.map(smilesOf)).toEqual(expected);
    expect(added[0]!.atoms.find(entry => entry.id === "a1")!.isotope).toBe(13);
    expect(added[1]!.atoms.find(entry => entry.id === "n")!.formalCharge).toBe(1);
    expect(added[2]!.bonds.find(entry => entry.id === "b1")!.display?.bondStyle).toBe("wedge");
    // Moved as a block: every atom by one offset, so the wedge still points where it did.
    const dx = added[2]!.atoms[0]!.x - sources[2]!.atoms[0]!.x;
    const dy = added[2]!.atoms[0]!.y - sources[2]!.atoms[0]!.y;
    added[2]!.atoms.forEach((entry, index) => {
      expect(entry.x - sources[2]!.atoms[index]!.x).toBeCloseTo(dx, 6);
      expect(entry.y - sources[2]!.atoms[index]!.y).toBeCloseTo(dy, 6);
    });
  });

  it("refuses a source with no molecule, and changes nothing", async () => {
    const editor = await mountSurface();
    await append(editor, [ethanol(editor.document!, "mol-1")]);
    const before = editor.document;
    const result = await append(editor, createEmptyDocument());
    expect(result).toEqual({ appended: false, reason: "There is no molecule to add.", warnings: [] });
    expect(editor.document).toBe(before);
    const none = await append(editor, []);
    expect(none.appended).toBe(false);
    expect(editor.document).toBe(before);
    // The one undo entry is still the first append's.
    await act(async () => editor.undo());
    expect(pageMolecules(editor.document!)).toHaveLength(0);
  });

  it("refuses while the editor is loading", () => {
    const host = document.createElement("div");
    document.body.append(host);
    // Not under act: the editor has not rendered (or published) when the page first calls it.
    surface = createChemDraftSurface(host, { mainWindowProps: { shortcutPlatform: "macos", tourMode: "suppress" } });
    expect(surface!.ready).toBe(false);
    expect(surface!.appendDrawing([], "Add")).toEqual({ appended: false, reason: "The editor has not loaded yet.", warnings: [] });
  });
});

describe("the surface's options", () => {
  it("opens on initialDocument, whose drawing Undo cannot remove", async () => {
    const empty = createEmptyDocument();
    const saved: ChemDraftDocument = { ...empty, pages: [{ ...empty.pages[0]!, objects: [] }] };
    const restored = { ...saved, pages: [{ ...saved.pages[0]!, objects: [ethanol(saved, "saved-1")] }] };
    const editor = await mountSurface({ initialDocument: restored });
    expect(pageMolecules(editor.document!).map(molecule => molecule.id)).toEqual(["saved-1"]);
    expect(smilesOf(pageMolecules(editor.document!)[0]!)).toBe("CCO");
    await act(async () => editor.undo());
    expect(pageMolecules(editor.document!).map(molecule => molecule.id)).toEqual(["saved-1"]);
  });

  const pasteEvent = () => {
    const event = new Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(event, "clipboardData", { value: {
      types: ["text/plain"], items: [], files: [], getData: (type: string) => (type === "text/plain" ? "CCO" : "")
    } });
    return event;
  };

  it("takes the page's pastes by default, as in the game", async () => {
    await mountSurface();
    const event = pasteEvent();
    await act(async () => { document.body.dispatchEvent(event); });
    expect(event.defaultPrevented).toBe(true);
  });

  it("with windowPaste false leaves every paste to the host page and its Paste command inserts nothing", async () => {
    const editor = await mountSurface({ windowPaste: false });
    const event = pasteEvent();
    await act(async () => { document.body.dispatchEvent(event); });
    expect(event.defaultPrevented).toBe(false);
    const before = editor.document;
    await command("clipboard.paste");
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 50)); });
    expect(editor.document).toBe(before);
    // Appending still works.
    expect((await append(editor, [ethanol(editor.document!, "mol-1")])).appended).toBe(true);
  });
});

describe("appendedMoleculeChange (the append's own chemistry check)", () => {
  it("passes a molecule moved as a block and names any change of chemistry or geometry", async () => {
    const { appendedMoleculeChange } = await import("../../MainWindow");
    const doc = emptyGameDocument("check");
    const source = wedgedButanol(doc, "butanol");
    const moved = { ...source, atoms: source.atoms.map(entry => ({ ...entry, x: entry.x + 40, y: entry.y - 10 })) };
    expect(appendedMoleculeChange(source, moved, 40, -10)).toBeUndefined();
    const relabelled = { ...moved, atoms: moved.atoms.map(entry => entry.id === "a1" ? { ...entry, isotope: 13 } : entry) };
    expect(appendedMoleculeChange(source, relabelled, 40, -10)).toBe("atom a1 (C) changed");
    const charged = { ...moved, atoms: moved.atoms.map(entry => entry.id === "a3" ? { ...entry, formalCharge: -1 } : entry) };
    expect(appendedMoleculeChange(source, charged, 40, -10)).toBe("atom a3 (O) changed");
    const unwedged = { ...moved, bonds: moved.bonds.map(entry => entry.id === "b1" ? { ...entry, display: undefined } : entry) };
    expect(appendedMoleculeChange(source, unwedged, 40, -10)).toBe("bond b1 changed");
    const bent = { ...moved, atoms: moved.atoms.map(entry => entry.id === "a5" ? { ...entry, x: entry.x + 5 } : entry) };
    expect(appendedMoleculeChange(source, bent, 40, -10)).toBe("atom a5 moved out of place");
  });
});

describe("placeClearOf", () => {
  const page = { width: 1000, height: 800, margin: 20 };
  const size = { width: 100, height: 60 };

  it("centres a block on an empty page", () => {
    expect(placeClearOf([], size, page, 30, 400)).toEqual({ x: 450, y: 370 });
  });

  it("puts a block to the right of the drawing, then wraps to a new row", () => {
    const drawn: PageBox[] = [{ x: 100, y: 100, width: 100, height: 60 }];
    expect(placeClearOf(drawn, size, page, 30, 400)).toEqual({ x: 230, y: 100 });
    const row: PageBox[] = [...drawn, { x: 230, y: 100, width: 100, height: 60 }, { x: 360, y: 100, width: 100, height: 60 }];
    // A fourth block would end past the row's width (100 + 400): it starts the next row.
    expect(placeClearOf(row, size, page, 30, 400)).toEqual({ x: 100, y: 190 });
  });

  it("fills a gap only where the block keeps the whole gap clear", () => {
    const drawn: PageBox[] = [{ x: 100, y: 100, width: 100, height: 60 }, { x: 260, y: 100, width: 100, height: 60 }];
    const placed = placeClearOf(drawn, size, page, 30, 600)!;
    for (const box of drawn) {
      expect(overlaps({ ...placed, ...size }, { x: box.x - 29, y: box.y - 29, width: box.width + 58, height: box.height + 58 })).toBe(false);
    }
  });

  it("refuses when no clear spot is left on the page", () => {
    expect(placeClearOf([{ x: 20, y: 20, width: 960, height: 760 }], size, page, 30, 400)).toBeUndefined();
    expect(placeClearOf([], { width: 2000, height: 10 }, page, 30, 400)).toBeUndefined();
  });
});
