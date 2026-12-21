// @vitest-environment jsdom
/**
 * The problem-set builder's append on ChemDraft's real editor (createChemDraftSurface: MainWindow in the game
 * configuration): molecules added beside the drawing as one undoable edit, with fresh object ids, placed clear
 * of what is there, selected, and with their chemistry exactly as given; a refused append changes nothing.
 * Also the surface's initialDocument and windowPaste options, and the pure placement (placeClearOf).
 */
import { act } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  applyPatch, checkChangedObjectReferences, createEmptyDocument, type BracketObject, type ChemDraftDocument, type DocumentObject,
  type ElectronMarkObject,
  type MoleculeAtom, type MoleculeBond, type MoleculeObject
} from "@chemdraft/chem-core";
import { openChemDraftPayload } from "@chemdraft/cdx-compat";
import { createSmilesMolecule, SMILES_PASTE_SOURCE } from "@chemdraft/document-workflow-core";
import { depictSmiles2D } from "@chemdraft/ocl-adapter";
import { measureObjectDepiction, moleculeVisualBoundsForArrangement } from "@chemdraft/layout-engine";
import { documentObjectInteractionBounds } from "../../documentWorkflow";
import { activeMoleculePage } from "../../plugins/selectionSnapshot";
import { DOM_COMMAND_EVENT } from "../../window-manager";
import { BRACKETS_REFUSAL, findBracket } from "./brackets";
import { createChemDraftSurface, initialDocumentChange, type ChemDraftSurfaceOptions } from "./chemdraftSurface";
import { createMarkDrawDocument } from "./drawPage";
import { DRAFT_RESTORE_REFUSED, placeClearOf, type EditorSurface, type PageBox } from "./drawSurface";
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

  it("refuses while the editor is loading", async () => {
    const host = document.createElement("div");
    document.body.append(host);
    // Inside act, before it returns: React renders (and the editor publishes) only once act ends, so the page's
    // first call finds the editor still loading.
    await act(async () => {
      surface = createChemDraftSurface(host, { mainWindowProps: { shortcutPlatform: "macos", tourMode: "suppress" } });
      expect(surface.ready).toBe(false);
      expect(surface.appendDrawing([ethanol(emptyGameDocument("loading"), "mol-1")], "Add"))
        .toEqual({ appended: false, reason: "The editor has not loaded yet.", warnings: [] });
    });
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
    const { appendedMoleculeChange } = await import("./drawSurface");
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

  it("uses the rest of the page when nothing fits beside the drawing", () => {
    // One box near the lower right: no row starting at its left edge has room, the top left does.
    const drawn: PageBox[] = [{ x: 860, y: 700, width: 100, height: 60 }];
    expect(placeClearOf(drawn, size, page, 30, 400)).toEqual({ x: 20, y: 20 });
  });

  it("keeps each side's own margin", () => {
    const margins = { width: 1000, height: 800, margin: { top: 10, right: 270, bottom: 10, left: 50 } };
    const drawn: PageBox[] = [{ x: 50, y: 10, width: 550, height: 780 }];
    // 630..730: the gap clear of the drawing, and ending exactly at the 270-unit right margin.
    expect(placeClearOf(drawn, size, margins, 30, 2000)).toEqual({ x: 630, y: 10 });
    expect(placeClearOf(drawn, size, { ...margins, margin: { ...margins.margin, right: 280 } }, 30, 2000)).toBeUndefined();
  });

  it("stays fast among a thousand objects", () => {
    // A staggered grid of 32 by 32 marks (every edge different) with one hole left at the bottom right, and rows
    // as wide as the page: testing every candidate corner against every box took seconds here.
    const boxes: PageBox[] = [];
    for (let row = 0; row < 32; row++) {
      for (let column = 0; column < 32; column++) {
        if (row === 31 && column === 31) continue;
        boxes.push({ x: 20 + column * 60 + row * 0.01, y: 20 + row * 60 + column * 0.01, width: 20, height: 20 });
      }
    }
    const wide = { width: 1960, height: 1960, margin: 20 };
    const started = performance.now();
    // 50 units plus the gap on both sides is wider than any space between marks: only the hole has room.
    const placed = placeClearOf(boxes, { width: 50, height: 50 }, wide, 5, 2000);
    const elapsed = performance.now() - started;
    expect(placed).toBeDefined();
    expect(placed!.x).toBeGreaterThan(1840);
    expect(placed!.y).toBeGreaterThan(1840);
    for (const box of boxes) {
      expect(overlaps({ ...placed!, width: 50, height: 50 }, { x: box.x - 4.9, y: box.y - 4.9, width: box.width + 9.8, height: box.height + 9.8 })).toBe(false);
    }
    expect(elapsed).toBeLessThan(250);
  });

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

/** A charge mark (+1) whose centre is `centre`: bound to an atom when `atom` is given, else floating. Left
 *  without `atomAssociation` and on a point, it is a legacy mark, which normalization ties to the nearest atom. */
const chargeMark = (id: string, centre: { x: number; y: number }, atom?: { objectId: string; atomId: string }): ElectronMarkObject => ({
  id, type: "electron-mark", markKind: "charge", charge: 1, x: centre.x - 4, y: centre.y - 4, width: 8, height: 8, rotation: 0, style: {},
  anchor: atom ? { kind: "atom", ...atom } : { kind: "point", point: centre },
  ...(atom ? { atomAssociation: "explicit" as const } : {})
});
/** A one-page document holding `objects`. */
const documentOf = (objects: DocumentObject[]): ChemDraftDocument => {
  const empty = createEmptyDocument();
  return { ...empty, pages: [{ ...empty.pages[0]!, id: "source-page", objects }] };
};
/** Every object id `object` refers to (the schema's list of live references). */
const referencesOf = (object: DocumentObject) => {
  const ids: string[] = [];
  checkChangedObjectReferences(undefined, object, id => ids.push(id));
  return ids;
};
/** An n-carbon zigzag chain, its frame turned by `rotation` degrees. */
const chain = (doc: ChemDraftDocument, id: string, carbons: number, rotation: number): MoleculeObject => ({
  ...nativeMolecule(doc, id,
    Array.from({ length: carbons }, (_, index) => atom(`c${index}`, "C", 300 + 19 * index, index % 2 ? 289 : 300)),
    Array.from({ length: carbons - 1 }, (_, index) => bond(`b${index}`, `c${index}`, `c${index + 1}`))),
  rotation
});

const ME_AND_R_CDXML = `<?xml version="1.0" encoding="UTF-8"?>
<CDXML CreationProgram="Append Test">
  <page id="20" BoundingBox="0 0 540 720">
    <fragment id="1">
      <n id="2" p="100 100"/>
      <n id="3" p="120 110" NodeType="Fragment">
        <fragment id="10">
          <n id="11" p="120 110"/>
          <n id="15" p="110 105" NodeType="ExternalConnectionPoint"/>
          <b id="19" B="15" E="11"/>
        </fragment>
        <t p="118 113"><s font="70" size="8">Me</s></t>
      </n>
      <n id="4" p="80 110" NodeType="GenericNickname" GenericNickname="R1"><t p="78 113"><s font="70" size="8">R1</s></t></n>
      <b id="5" B="2" E="3"/>
      <b id="6" B="2" E="4"/>
    </fragment>
  </page>
</CDXML>`;

/** brackets-sru.cdxml (a repeat unit), with a second, ordinary molecule beside it when `withEthanol`. */
const sruCdxml = (withEthanol: boolean) => `<?xml version="1.0" encoding="UTF-8"?>
<CDXML CreationProgram="Append Test">
  <page id="p1" BoundingBox="0 0 612 792">
    <fragment id="f1">
      <n id="a1" p="110 110"/>
      <n id="a2" p="140 110"/>
      <b id="bond1" B="a1" E="a2" Order="1"/>
    </fragment>
    ${withEthanol ? `<fragment id="f2">
      <n id="e1" p="300 300"/>
      <n id="e2" p="319 289"/>
      <n id="e3" p="338 300" Element="8"/>
      <b id="eb1" B="e1" E="e2"/>
      <b id="eb2" B="e2" E="e3"/>
    </fragment>` : ""}
    <graphic id="b1" GraphicType="Bracket" BracketType="Square" BoundingBox="87 138 75 90" LineWidth="1.125"/>
    <graphic id="b2" GraphicType="Bracket" BracketType="Square" BoundingBox="195 90 183 138" LineWidth="1.125"/>
    <bracketedgroup id="sru" BracketUsage="SRU" BracketedObjectIDs="f1">
      <bracketattachment id="attach1" GraphicID="b1"/>
      <bracketattachment id="attach2" GraphicID="b2"/>
    </bracketedgroup>
  </page>
</CDXML>`;

const openCdxml = (contents: string) => {
  const opened = openChemDraftPayload(contents);
  expect(opened.document, "the CDXML opens").toBeDefined();
  return opened.document!;
};

describe("appendDrawing keeps every molecule and every reference", () => {
  it("keeps two molecules that share an id in one list as two molecules, each unchanged", async () => {
    const editor = await mountSurface();
    const doc = editor.document!;
    const sources = [ethanol(doc, "shared"), labelledEster(doc, "shared")];
    const result = await append(editor, sources);
    expect(result).toEqual({ appended: true, objectIds: [expect.any(String), expect.any(String)], warnings: [] });
    if (!result.appended) return;
    const added = result.objectIds.map(id => pageMolecules(editor.document!).find(molecule => molecule.id === id)!);
    expect(added.map(smilesOf)).toEqual(sources.map(smilesOf));
    expect(added[1]!.atoms.find(entry => entry.id === "a1")!.isotope).toBe(13);
  });

  it("keeps two same-id molecules of one file page apart", async () => {
    const editor = await mountSurface();
    const doc = editor.document!;
    const first = tetramethylammonium(doc, "shared");
    const second = { ...tetramethylammonium(doc, "shared"), atoms: tetramethylammonium(doc, "shared").atoms.map(entry => ({ ...entry, x: entry.x + 200 })) };
    const result = await append(editor, documentOf([first, second]));
    expect(result.appended).toBe(true);
    if (!result.appended) return;
    expect(pageMolecules(editor.document!)).toHaveLength(2);
    for (const molecule of pageMolecules(editor.document!)) expect(smilesOf(molecule)).toBe("C[N+](C)(C)C");
  });

  it("refuses, changing nothing, a mark that names an id two molecules share", async () => {
    const editor = await mountSurface();
    await append(editor, [ethanol(editor.document!, "mol-1")]);
    const before = editor.document;
    const doc = editor.document!;
    const file = documentOf([ethanol(doc, "shared", 100, 100), ethanol(doc, "shared", 400, 100),
      chargeMark("plus", { x: 145, y: 92 }, { objectId: "shared", atomId: "a3" })]);
    const result = await append(editor, file);
    expect(result.appended).toBe(false);
    if (result.appended) return;
    expect(result.reason).toMatch(/share the id "shared"/);
    expect(editor.document).toBe(before);
  });

  /** Append `source` after one ethanol is on the page: refused whole, with a bracket reason, and nothing changed. */
  const expectRefusedWhole = async (source: (doc: ChemDraftDocument) => Parameters<EditorSurface["appendDrawing"]>[0]) => {
    const editor = await mountSurface();
    await append(editor, [ethanol(editor.document!, "drawn")]);
    const before = editor.document;
    const result = await append(editor, source(editor.document!));
    expect(result.appended).toBe(false);
    if (!result.appended) {
      expect(result.reason.startsWith(`${BRACKETS_REFUSAL} Found: `)).toBe(true);
      expect(result.reason).toMatch(/Nothing was added\.$/);
    }
    expect(editor.document).toBe(before);
    expect(pageMolecules(editor.document!)).toHaveLength(1);
    await act(async () => surface?.dispose());
    surface = undefined;
  };

  it("refuses a file holding a repeat-unit bracket whole, alone or with a molecule beside it", async () => {
    await expectRefusedWhole(() => openCdxml(sruCdxml(false)));
    await expectRefusedWhole(() => openCdxml(sruCdxml(true)));
  });

  it("refuses a rotated repeat-unit bracket pair whole, whatever the bracket covers", async () => {
    await expectRefusedWhole(doc => {
      const unit = chain(doc, "unit", 3, 45);
      const free = ethanol(doc, "free", 500, 500);
      const glyph = (id: string, side: "open" | "close", x: number): BracketObject => ({
        id, type: "bracket", bracketKind: "square", side, pairId: "pair", repeatUnit: true, bracketUsage: "sru", label: "n",
        containedObjectIds: ["unit"], x, y: 260, width: 8, height: 80, rotation: 45, style: {}
      });
      return documentOf([unit, free, glyph("open", "open", 280), glyph("close", "close", 350)]);
    });
  });

  it("refuses a decorative generic bracket whole, even one that holds nothing", async () => {
    await expectRefusedWhole(doc => documentOf([ethanol(doc, "free"),
      { id: "decor", type: "bracket", bracketKind: "round", bracketUsage: "generic", containedObjectIds: [],
        x: 600, y: 100, width: 8, height: 60, rotation: 0, style: {} } satisfies BracketObject]));
    // From a file: a lone bracket glyph beside an ordinary molecule.
    await expectRefusedWhole(() => openCdxml(`<?xml version="1.0" encoding="UTF-8"?>
<CDXML><page id="p1" BoundingBox="0 0 612 792">
  <fragment id="f1"><n id="a1" p="110 110"/><n id="a2" p="130 100"/><n id="a3" p="150 110" Element="8"/><b id="1" B="a1" E="a2"/><b id="2" B="a2" E="a3"/></fragment>
  <graphic id="g1" GraphicType="Bracket" BracketType="Square" BoundingBox="300 138 288 90"/>
</page></CDXML>`));
  });

  it("refuses a multiple-group bracket whole", async () => {
    await expectRefusedWhole(() => openCdxml(`<?xml version="1.0" encoding="UTF-8"?>
<CDXML><page id="p1" BoundingBox="0 0 612 792">
  <fragment id="f1"><n id="a1" p="110 110"/><n id="a2" p="140 110"/><b id="bond1" B="a1" E="a2" Order="1"/></fragment>
  <fragment id="f2"><n id="e1" p="300 300"/><n id="e2" p="319 289"/><n id="e3" p="338 300" Element="8"/><b id="eb1" B="e1" E="e2"/><b id="eb2" B="e2" E="e3"/></fragment>
  <graphic id="b1" GraphicType="Bracket" BracketType="Square" BoundingBox="87 138 75 90"/>
  <graphic id="b2" GraphicType="Bracket" BracketType="Square" BoundingBox="195 90 183 138"/>
  <bracketedgroup id="mg" BracketUsage="MultipleGroup" RepeatCount="3" BracketedObjectIDs="f1">
    <bracketattachment id="t1" GraphicID="b1"/><bracketattachment id="t2" GraphicID="b2"/>
  </bracketedgroup>
</page></CDXML>`));
  });

  it("refuses a CDXML file whose threefold bracket group is kept inside an unknown embeddedobject, beside ethane", async () => {
    const cdxml = `<?xml version="1.0" encoding="UTF-8"?>
<CDXML><page id="p1" BoundingBox="0 0 612 792">
  <fragment id="f1"><n id="a1" p="110 110"/><n id="a2" p="140 110"/><b id="bond1" B="a1" E="a2" Order="1"/></fragment>
  <embeddedobject id="e1" BoundingBox="200 200 300 300">
    <bracketedgroup id="mg" BracketUsage="MultipleGroup" RepeatCount="3" BracketedObjectIDs="f1"/>
  </embeddedobject>
</page></CDXML>`;
    const file = openCdxml(cdxml);
    const objects = file.pages.flatMap(page => page.objects);
    // As read: ethane, and the group only inside an unknown object, never a bracket object of its own.
    expect(objects.filter(object => object.type === "molecule").map(object => smilesOf(object as MoleculeObject))).toEqual(["CC"]);
    expect(objects.some(object => object.type === "bracket")).toBe(false);
    expect(objects.some(object => object.type === "unknown-compatibility-object" && object.sourceObjectType === "embeddedobject")).toBe(true);
    expect(findBracket(file)).toMatch(/bracket|repeat/i);
    await expectRefusedWhole(() => file);
  });

  it("returns its warnings with a refusal, as with a success", async () => {
    const editor = await mountSurface();
    const doc = editor.document!;
    const bracketed = await append(editor, documentOf([ethanol(doc, "free"),
      { id: "decor", type: "bracket", bracketKind: "round", bracketUsage: "generic", containedObjectIds: [],
        x: 600, y: 100, width: 8, height: 60, rotation: 0, style: {} } satisfies BracketObject]));
    expect(bracketed).toEqual({ appended: false, reason: expect.stringContaining(BRACKETS_REFUSAL),
      warnings: ["The drawing also holds 1 object that is not a molecule (bracket), which would not have been added."] });
    const markOnly = await append(editor, documentOf([chargeMark("plus", { x: 100, y: 100 })]));
    expect(markOnly).toEqual({ appended: false, reason: "There is no molecule to add.",
      warnings: ["The drawing also holds 1 object that is not a molecule (electron-mark), which would not have been added."] });
    expect(pageMolecules(editor.document!)).toHaveLength(0);
  });

  it("refuses a loose molecule carrying a cached repeat-unit note", async () => {
    const editor = await mountSurface();
    const molecule = ethanol(editor.document!, "unit");
    const noted: MoleculeObject = { ...molecule, chemistry: { ...molecule.chemistry!, warnings: [{
      code: "chemistry.bracket_multiplier", objectId: "unit",
      message: "Molecule unit is inside a repeat unit n; values and molecular graph exports are for one drawn copy only."
    }] } };
    const result = await append(editor, [noted, ethanol(editor.document!, "free")]);
    expect(result.appended).toBe(false);
    if (!result.appended) expect(result.reason).toMatch(/repeat unit/);
    expect(pageMolecules(editor.document!)).toHaveLength(0);
  });

  it("attaches an imported abbreviation and R-group to their own copy", async () => {
    const editor = await mountSurface();
    const file = openCdxml(ME_AND_R_CDXML);
    const source = file.pages[0]!.objects[0] as MoleculeObject;
    expect(source.superatoms.map(entry => entry.label)).toEqual(["Me"]);
    expect(source.rGroups.map(entry => entry.label)).toEqual(["R1"]);
    expect(source.superatoms[0]!.attachmentPoints[0]!.objectId).toBe(source.id);
    // Twice, so the second copy's references cannot fall back on the first's.
    for (const label of ["Add File", "Add File Again"]) {
      const result = await append(editor, file, label);
      expect(result.appended, label).toBe(true);
    }
    const molecules = pageMolecules(editor.document!);
    expect(molecules).toHaveLength(2);
    for (const molecule of molecules) {
      expect(molecule.superatoms[0]!.attachmentPoints.map(anchor => anchor.objectId)).toEqual([molecule.id]);
      expect(molecule.rGroups[0]!.attachmentPoints.map(anchor => anchor.objectId)).toEqual([molecule.id]);
      expect(referencesOf(molecule).every(id => id === molecule.id)).toBe(true);
    }
  });

  it("moves an attachment point that holds a page position with its molecule", async () => {
    const { appendMoleculesToDocument } = await import("../../MainWindow");
    const page = emptyGameDocument("target");
    const molecule = ethanol(page, "labelled");
    const anchored: MoleculeObject = { ...molecule, superatoms: [{ label: "Et", atomIds: ["a1", "a2"], warnings: [],
      attachmentPoints: [{ kind: "point", point: { x: 338, y: 300 } }] }] };
    const prepared = appendMoleculesToDocument(applyPatch(page, { op: "addObject", pageId: "target-page", object: ethanol(page, "drawn") }), [anchored]);
    expect("document" in prepared).toBe(true);
    if (!("document" in prepared)) return;
    const added = prepared.document.pages[0]!.objects.find(object => object.id === prepared.objectIds[0]) as MoleculeObject;
    const dx = added.atoms[0]!.x - molecule.atoms[0]!.x, dy = added.atoms[0]!.y - molecule.atoms[0]!.y;
    expect(Math.hypot(dx, dy)).toBeGreaterThan(0);
    expect(added.superatoms[0]!.attachmentPoints[0]!.point).toEqual({ x: 338 + dx, y: 300 + dy });
  });

  it("adds one molecule object listed twice in one append as two molecules, each unchanged", async () => {
    const editor = await mountSurface();
    const molecule = labelledEster(editor.document!, "mol-1");
    const listed = await append(editor, [molecule, molecule]);
    expect(listed.appended).toBe(true);
    if (!listed.appended) return;
    expect(new Set(listed.objectIds).size).toBe(2);
    // The same object twice on one file page, too.
    const filed = await append(editor, documentOf([molecule, molecule]));
    expect(filed.appended).toBe(true);
    if (!filed.appended) return;
    expect(new Set([...listed.objectIds, ...filed.objectIds]).size).toBe(4);
    const added = pageMolecules(editor.document!);
    expect(added.map(object => object.id)).toEqual([...listed.objectIds, ...filed.objectIds]);
    for (const copy of added) {
      expect(smilesOf(copy)).toBe(smilesOf(molecule));
      expect(copy.atoms.find(entry => entry.id === "a1")!.isotope).toBe(13);
    }
  });

  it("gives an import an id never issued before in the session, even after Undo", async () => {
    const editor = await mountSurface();
    const first = await append(editor, [ethanol(editor.document!, "mol-1")]);
    await act(async () => editor.undo());
    const second = await append(editor, [labelledEster(editor.document!, "mol-2")]);
    expect(first.appended && second.appended).toBe(true);
    if (!first.appended || !second.appended) return;
    expect(second.objectIds[0]).not.toBe(first.objectIds[0]);
  });

  it("places rotated molecules clear of each other as drawn", async () => {
    const editor = await mountSurface();
    const turned = chain(editor.document!, "chain", 11, 90);
    const first = await append(editor, [turned]);
    const second = await append(editor, [turned]);
    expect(first.appended && second.appended).toBe(true);
    if (!first.appended || !second.appended) return;
    const objects = pageObjects(editor.document);
    // As drawn: the layout engine's bounds of the turned molecule, not its stored frame.
    const drawn = (id: string) => moleculeVisualBoundsForArrangement(objects.find(object => object.id === id) as MoleculeObject);
    const [a, b] = [drawn(first.objectIds[0]!), drawn(second.objectIds[0]!)];
    // Turned upright: taller than wide, as drawn.
    expect(a.height).toBeGreaterThan(a.width);
    expect(overlaps(a, b)).toBe(false);
  });
});

describe("Paste with windowPaste false", () => {
  afterEach(() => vi.restoreAllMocks());

  const stubClipboard = (text: string) => {
    const readText = vi.fn(async () => text);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { readText, read: vi.fn(async () => []) } });
    return readText;
  };

  it("reads nothing and inserts nothing into a focused field", async () => {
    await mountSurface({ windowPaste: false });
    const readText = stubClipboard("CO");
    const execCommand = vi.fn(() => true);
    Object.defineProperty(document, "execCommand", { configurable: true, value: execCommand });
    const field = document.createElement("input");
    document.body.append(field);
    field.focus();
    expect(document.activeElement).toBe(field);
    await command("clipboard.paste");
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 50)); });
    expect(readText).not.toHaveBeenCalled();
    expect(execCommand).not.toHaveBeenCalled();
    field.remove();
  });

  it("leaves the canvas unchanged with a molecule on the clipboard", async () => {
    const editor = await mountSurface({ windowPaste: false });
    stubClipboard("CCO");
    const before = editor.document;
    await command("clipboard.paste");
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 50)); });
    expect(editor.document).toBe(before);
    expect(pageMolecules(editor.document!)).toHaveLength(0);
  });
});

describe("restoring a draft (initialDocument)", () => {
  it("refuses a draft the editor would open changed, before mounting anything", () => {
    const empty = createEmptyDocument();
    const molecule = ethanol(empty, "saved-1");
    const oxygen = molecule.atoms.find(entry => entry.element === "O")!;
    // A legacy floating + beside the oxygen of a neutral ethanol: opening ties it to the oxygen.
    const draft: ChemDraftDocument = { ...empty, pages: [{ ...empty.pages[0]!, objects: [
      molecule, chargeMark("plus", { x: oxygen.x + 7, y: oxygen.y - 7 })] }] };
    const host = document.createElement("div");
    document.body.append(host);
    let refused: unknown;
    try {
      createChemDraftSurface(host, { initialDocument: draft });
    } catch (error) {
      refused = error;
    }
    expect(refused).toBeInstanceOf(Error);
    expect((refused as Error).name).toBe(DRAFT_RESTORE_REFUSED);
    expect((refused as Error).name).toBe("DraftRestoreRefused");
    expect((refused as Error).message).toMatch(/^The saved drawing cannot be restored unchanged: in molecule saved-1, atom a3 \(O\) changed\.$/);
    expect(host.childElementCount).toBe(0);
    host.remove();
    expect(initialDocumentChange(draft)).toMatch(/atom a3 \(O\) changed/);
  });

  /** A one-page draft holding `objects`. */
  const draftOf = (objects: DocumentObject[]): ChemDraftDocument => {
    const empty = createEmptyDocument();
    return { ...empty, pages: [{ ...empty.pages[0]!, objects }] };
  };

  it("restores a draft with a real explicit charge mark, tied to its atom as saved", async () => {
    const empty = createEmptyDocument();
    const drawn = tetramethylammonium(empty, "saved-1");
    // As the editor saves it: the + mark's charge is the atom's, recorded as markCharge.
    const base: MoleculeObject = { ...drawn, atoms: drawn.atoms.map(entry => entry.element === "N" ? { ...entry, markCharge: 1 } : entry) };
    const nitrogen = base.atoms.find(entry => entry.element === "N")!;
    const mark = chargeMark("plus", { x: nitrogen.x + 8, y: nitrogen.y - 8 }, { objectId: "saved-1", atomId: nitrogen.id });
    const draft = draftOf([base, mark]);
    expect(initialDocumentChange(draft)).toBeUndefined();
    const editor = await mountSurface({ initialDocument: draft });
    expect(pageMolecules(editor.document!).map(smilesOf)).toEqual(["C[N+](C)(C)C"]);
    const restored = pageObjects(editor.document).find(object => object.id === "plus") as ElectronMarkObject;
    expect(restored.anchor).toMatchObject({ kind: "atom", objectId: "saved-1", atomId: nitrogen.id });
    expect(restored.atomAssociation).toBe("explicit");
  });

  it("refuses a draft whose floating lone pair the editor would tie to an atom", () => {
    const empty = createEmptyDocument();
    const molecule = ethanol(empty, "saved-1");
    const oxygen = molecule.atoms.find(entry => entry.element === "O")!;
    const centre = { x: oxygen.x + 5, y: oxygen.y - 5 };
    const lonePair: ElectronMarkObject = { id: "pair", type: "electron-mark", markKind: "lone-pair",
      x: centre.x - 4, y: centre.y - 2, width: 8, height: 4, rotation: 0, style: {}, anchor: { kind: "point", point: centre } };
    expect(initialDocumentChange(draftOf([molecule, lonePair]))).toMatch(/mark pair would be tied differently/);
  });

  it("refuses a draft whose cached repeat-unit refusal the editor would drop", () => {
    const empty = createEmptyDocument();
    const molecule = ethanol(empty, "unit");
    const noted: MoleculeObject = { ...molecule, chemistry: { ...molecule.chemistry!, warnings: [{
      code: "chemistry.bracket_multiplier", objectId: "unit",
      message: "Molecule unit is inside a repeat unit n; values and molecular graph exports are for one drawn copy only."
    }] } };
    expect(readDrawing(draftOf([noted])).status).toBe("unreadable");
    expect(initialDocumentChange(draftOf([noted]))).toMatch(/would read differently/);
  });

  it("restores a draft whose marks are tied to their atoms exactly", async () => {
    const empty = createEmptyDocument();
    const base = tetramethylammonium(empty, "saved-1");
    const draft: ChemDraftDocument = { ...empty, pages: [{ ...empty.pages[0]!, objects: [base] }] };
    expect(initialDocumentChange(draft)).toBeUndefined();
    const editor = await mountSurface({ initialDocument: draft });
    expect(pageMolecules(editor.document!).map(smilesOf)).toEqual(["C[N+](C)(C)C"]);
  });
});

describe("placement by painted ink", () => {
  it("keeps the painted extents of 90-unit vertical bonds apart, at thin and thick strokes", async () => {
    const { appendMoleculesToDocument } = await import("../../MainWindow");
    const base = emptyGameDocument("ink");
    // One bond, 90 units long and upright: its stored frame has no width, its stroke has.
    const vertical = (id: string, stroke?: number): MoleculeObject => {
      const molecule = nativeMolecule(base, id, [atom("a1", "C", 300, 300), atom("a2", "C", 300, 390)], [bond("b1", "a1", "a2")]);
      return stroke === undefined ? molecule : { ...molecule, style: { ...molecule.style, bondStrokeWidthPx: stroke } };
    };
    let doc = applyPatch(base, { op: "addObject", pageId: "ink-page", object: vertical("drawn", 160) });
    for (const [index, stroke] of [undefined, 160, 1, 160, undefined].entries()) {
      const prepared = appendMoleculesToDocument(doc, [vertical(`v${index}`, stroke)]);
      expect("document" in prepared ? "added" : prepared.reason, `import ${index}`).toBe("added");
      if (!("document" in prepared)) return;
      doc = prepared.document;
    }
    const page = doc.pages[0]!;
    expect(page.objects).toHaveLength(6);
    const painted = page.objects.map(object => measureObjectDepiction(page, object)!.bounds!);
    // A thick stroke paints well beyond the bond's line.
    expect(painted[0]!.width).toBeGreaterThanOrEqual(160);
    for (const [i, a] of painted.entries()) {
      for (const b of painted.slice(i + 1)) expect(overlaps(a, b), JSON.stringify([a, b])).toBe(false);
    }
  });
});

describe("placement on a real page", () => {
  it("fills a phone-sized page with thirty imports", async () => {
    const { appendMoleculesToDocument } = await import("../../MainWindow");
    let page = createMarkDrawDocument({ windowWidth: 375, windowHeight: 812, screenWidth: 375, screenHeight: 812, phone: true });
    for (let index = 1; index <= 30; index++) {
      const prepared = appendMoleculesToDocument(page, [ethanol(page, `mol-${index}`)]);
      expect("document" in prepared ? "added" : prepared.reason, `import ${index}`).toBe("added");
      if (!("document" in prepared)) return;
      page = prepared.document;
    }
    expect(pageMolecules(page)).toHaveLength(30);
  });
});

describe("setActive switches the editor's keys and clipboard off and on", () => {
  /** A real key event on `target`, bubbling and cancelable as the browser sends it. */
  const press = async (target: EventTarget, init: KeyboardEventInit) => {
    await act(async () => {
      target.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init }));
      target.dispatchEvent(new KeyboardEvent("keyup", { bubbles: true, cancelable: true, ...init }));
    });
  };
  /** A clipboard event on `target` carrying `text`; whether a handler took it (preventDefault). */
  const clipboardEvent = async (target: EventTarget, type: "copy" | "cut" | "paste", text = "") => {
    const data = new Map<string, string>(text ? [["text/plain", text]] : []);
    const clipboardData = {
      types: [...data.keys()], items: [], files: [],
      getData: (format: string) => data.get(format) ?? "",
      setData: vi.fn((format: string, value: string) => { data.set(format, value); }),
      clearData: vi.fn()
    };
    const event = new Event(type, { bubbles: true, cancelable: true });
    Object.defineProperty(event, "clipboardData", { value: clipboardData });
    await act(async () => { target.dispatchEvent(event); });
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); });
    return { taken: event.defaultPrevented, written: clipboardData.setData.mock.calls.length };
  };
  /** A button outside the editor, focused, as the builder's own controls are. */
  const outsideButton = () => {
    const button = document.createElement("button");
    button.textContent = "Next";
    document.body.append(button);
    button.focus();
    expect(document.activeElement).toBe(button);
    return button;
  };

  it("inactive, leaves the drawing alone whatever is pressed; active again, Cmd+Z undoes", async () => {
    const editor = await mountSurface();
    const added = await append(editor, [ethanol(editor.document!, "mol-1")]);
    expect(added.appended).toBe(true);
    const before = editor.document;
    const tool = editor.tool;
    expect(before!.selection.objectIds).toHaveLength(1);
    const button = outsideButton();

    await act(async () => editor.setActive(false));
    expect(document.activeElement).toBe(button);
    await press(button, { key: "z", code: "KeyZ", metaKey: true });
    await press(button, { key: "z", code: "KeyZ", ctrlKey: true });
    await press(button, { key: "z", code: "KeyZ", metaKey: true, shiftKey: true });
    await press(button, { key: "y", code: "KeyY", ctrlKey: true });
    await press(button, { key: "Delete", code: "Delete" });
    await press(button, { key: "Backspace", code: "Backspace" });
    await press(button, { key: "a", code: "KeyA", metaKey: true });
    await press(button, { key: "Escape", code: "Escape" });
    for (const key of ["2", "3", "e", "t", "o"]) await press(button, { key, code: key.match(/\d/) ? `Digit${key}` : `Key${key.toUpperCase()}` });
    // On the body too, where the editor's own shortcuts normally land.
    await press(document.body, { key: "z", code: "KeyZ", metaKey: true });
    await press(document.body, { key: "Delete", code: "Delete" });
    expect(editor.document).toBe(before);
    expect(editor.tool).toBe(tool);
    expect(await clipboardEvent(button, "copy")).toEqual({ taken: false, written: 0 });
    expect(await clipboardEvent(button, "cut")).toEqual({ taken: false, written: 0 });
    expect(await clipboardEvent(document.body, "paste", "CCO")).toEqual({ taken: false, written: 0 });
    expect(editor.document).toBe(before);
    expect(pageMolecules(editor.document!)).toHaveLength(1);

    await act(async () => editor.setActive(true));
    button.focus();
    await press(button, { key: "z", code: "KeyZ", metaKey: true });
    expect(pageMolecules(editor.document!)).toHaveLength(0);
    button.remove();
  });

  it("inactive, copy on the body takes nothing; active again, it copies the selection", async () => {
    const editor = await mountSurface();
    await append(editor, [ethanol(editor.document!, "mol-1")]);
    await act(async () => editor.setActive(false));
    expect(await clipboardEvent(document.body, "copy")).toEqual({ taken: false, written: 0 });
    await act(async () => editor.setActive(true));
    const copied = await clipboardEvent(document.body, "copy");
    expect(copied.taken).toBe(true);
    expect(copied.written).toBeGreaterThan(0);
  });

  it("on Windows keys, inactive Ctrl+Z and Delete do nothing; active again, Ctrl+Z undoes", async () => {
    const editor = await mountSurface({ mainWindowProps: { shortcutPlatform: "windows" } });
    await append(editor, [ethanol(editor.document!, "mol-1")]);
    const before = editor.document;
    const button = outsideButton();
    await act(async () => editor.setActive(false));
    await press(button, { key: "z", code: "KeyZ", ctrlKey: true });
    await press(button, { key: "Delete", code: "Delete" });
    await press(button, { key: "a", code: "KeyA", ctrlKey: true });
    expect(editor.document).toBe(before);
    await act(async () => editor.setActive(true));
    button.focus();
    await press(button, { key: "z", code: "KeyZ", ctrlKey: true });
    expect(pageMolecules(editor.document!)).toHaveLength(0);
    button.remove();
  });
});

describe("appendDrawing on a phone's page (375 px)", () => {
  /** A straight 40-carbon chain, as SMILES paste draws it: far wider than a phone's page. */
  const chain40 = (id: string): MoleculeObject => ({
    ...createSmilesMolecule(emptyGameDocument("paste"), { x: 120, y: 120 }, depictSmiles2D("C".repeat(40), { openUnspecifiedDoubleBonds: true }),
      "C".repeat(40), SMILES_PASTE_SOURCE, { openUnspecifiedDoubleBonds: true }),
    id
  });
  const phonePage = () => createMarkDrawDocument({ windowWidth: 375, windowHeight: 812, screenWidth: 375, screenHeight: 812, phone: true });

  it("adds a 40-carbon chain by growing the page, as one undo step, with its chemistry exactly as pasted", async () => {
    const width = window.innerWidth;
    Object.defineProperty(window, "innerWidth", { value: 375, configurable: true });
    try {
      const initial = phonePage();
      const editor = await mountSurface({ initialDocument: initial });
      const before = activeMoleculePage(editor.document!)!;
      const ethyl = await append(editor, [ethanol(editor.document!, "ethanol")]);
      expect(ethyl.appended).toBe(true);
      const result = await append(editor, [chain40("chain")]);
      expect(result).toMatchObject({ appended: true });
      if (!result.appended) return;
      const page = activeMoleculePage(editor.document!)!;
      // The chain is wider than the phone's page: the page grew to hold it, and nothing was refused for space.
      expect(page.width).toBeGreaterThan(before.width);
      const objects = pageObjects(editor.document);
      const added = objects.find(object => object.id === result.objectIds[0])!;
      expect(smilesOf(added as MoleculeObject)).toBe("C".repeat(40));
      const box = documentObjectInteractionBounds(added, objects);
      expect(box.x >= 0 && box.y >= 0 && box.x + box.width <= page.width && box.y + box.height <= page.height).toBe(true);
      const other = objects.find(object => object.id !== added.id)!;
      expect(overlaps(box, documentObjectInteractionBounds(other, objects))).toBe(false);
      // One undo step takes the chain and the page's growth away together.
      await act(async () => editor.undo());
      expect(pageMolecules(editor.document!)).toHaveLength(1);
      expect([activeMoleculePage(editor.document!)!.width, activeMoleculePage(editor.document!)!.height]).toEqual([before.width, before.height]);
    } finally {
      Object.defineProperty(window, "innerWidth", { value: width, configurable: true });
    }
  });

  it("never refuses for space while a set is under its limit: sixty 40-carbon chains on a phone's page, none overlapping", async () => {
    const { appendMoleculesToDocument } = await import("../../MainWindow");
    const initial = phonePage();
    const base = initial.pages[0]!;
    const empty = createEmptyDocument();
    const source: ChemDraftDocument = { ...empty, pages: Array.from({ length: 60 }, (_, index) => ({ ...empty.pages[0]!, id: `p${index}`, objects: [chain40(`chain-${index}`)] })) };
    const prepared = appendMoleculesToDocument(initial, source);
    expect("document" in prepared ? prepared.objectIds.length : prepared.reason).toBe(60);
    if (!("document" in prepared)) return;
    const page = prepared.document.pages[0]!;
    // A chain does not fit the phone's page as it was: it grew.
    expect(page.width).toBeGreaterThan(base.width);
    expect(page.height).toBeGreaterThan(base.height);
    const objects = page.objects;
    const boxes = objects.map(object => documentObjectInteractionBounds(object, objects));
    for (const [index, box] of boxes.entries()) {
      expect(box.x >= 0 && box.y >= 0 && box.x + box.width <= page.width && box.y + box.height <= page.height, `chain ${index}`).toBe(true);
      for (const other of boxes.slice(index + 1)) expect(overlaps(box, other)).toBe(false);
    }
    expect(new Set(objects.map(object => smilesOf(object as MoleculeObject)))).toEqual(new Set(["C".repeat(40)]));
  }, 60_000);
});

describe("the window title", () => {
  it("is MainWindow's own by default, as in the game, and left to the host page with windowTitle false", async () => {
    document.title = "NMR Match";
    const game = await mountSurface();
    await append(game, [ethanol(game.document!, "mol-1")]);
    expect(document.title).toMatch(/ChemDraft/);
    await act(async () => game.dispose());
    surface = undefined;

    document.title = "Problem Setter — NMR Match";
    const builder = await mountSurface({ mainWindowProps: { windowTitle: false } });
    await append(builder, [ethanol(builder.document!, "mol-2")]);
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); });
    expect(document.title).toBe("Problem Setter — NMR Match");
  });
});
