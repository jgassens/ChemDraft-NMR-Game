// @vitest-environment jsdom
/**
 * The Problem Setter page on a stand-in canvas (testSurface.ts): Step 1's paste routing and imports, Next (a
 * verified snapshot: imports and their editor commits first, the editor off, the count before anything is read,
 * brackets refused), the problem tiles (checks in the worker client, cuts, the enlarged cut view, names, stereo,
 * levels and moves), Back, the draft in storage (a refused restore, a rebuilt Step 2, saves flushed on pagehide,
 * only a tab's own draft written or removed), Start over, and Done, whose downloaded text must parse in the game
 * with zero notices (plan decision 4).
 */
import {
  applyPatch, createEmptyDocument, deserializeDocument, serializeDocument, type ChemDraftDocument, type DocumentObject, type ElectronMarkObject, type MoleculeAtom,
  type MoleculeBond, type MoleculeObject
} from "@chemdraft/chem-core";
import { createSmilesMolecule, SMILES_PASTE_SOURCE } from "@chemdraft/document-workflow-core";
import { depictSmiles2D } from "@chemdraft/ocl-adapter";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import * as OCL from "openchemlib";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseStructuresFile } from "../../mark/structuresFile";
import { fragmentsForProblem } from "../../mark/fragments";
import { suggestedStartFragment } from "../../mark/suggestedStart";
import { BRACKETS_REFUSAL } from "../../mark/brackets";
import { emptyGameDocument, nativeMolecule } from "../../mark/molecule";
import { CHECKS_FAILED } from "../core/checks";
import { MAX_PROBLEM_NAME_LENGTH } from "../core/limits";
import { createBuilderChecks, type BuilderChecks } from "../core/checksClient";
import { CANNOT_JOIN, CHECK_TOO_LONG, cuttableBonds, cutTarget, defaultCuts, fragmentsForCuts, fragmentsStartingAtAtom, HYDROGEN_ONLY_REFUSAL, NOT_SINGLE, toggleCut } from "../core/cuts";
import { FOREIGN_PASTE, type SmilesPasteDeps } from "../core/importStructures";
import type { NameLookup } from "../core/nameLookup";
import { countCanvasMolecules, STEREO_REFUSAL, TOO_MANY_MOLECULES } from "../core/readMolecule";
import { checkBuilderSet } from "../core/writeStructuresFile";
import { CORRUPT_DRAFT_NOTICE, DRAFT_KEY, STORAGE_DENIED_NOTICE, STORAGE_FULL_NOTICE } from "./draft";
import { PASTE_HELP, STEP1_LEAD } from "./markup";
import { SCROLL_INDICATOR_CLASS } from "./scrollIndicator";
import { MAX_BUILDER_PROBLEMS } from "../core/limits";
import { DRAFT_RESTORE_REFUSED } from "../../mark/drawSurface";
import { BOND_HIT_PX, depictTargetSmiles, MAX_ZOOM_BOND_PX, segmentDistance, zoomScale, type HitSegment } from "./depiction";
import {
  CHECKING, DONE_HOW_TO, DONE_NOT_CHECKED, DONE_RESTORING, DONE_STALE, DONE_WAITS, NOT_CHECKED, DRAFT_RESTORE_REFUSED_NOTICE, EDITOR_BROKEN, EDITOR_FAILED,
  EDITOR_LOADING, mountBuilder, NO_MOLECULES, piecesText, READING, SET_CHANGED, START_OVER_QUESTION,
  type BuilderDeps, type BuilderPage
} from "./page";
import { builderSetOf, SAVED_CUTS_NOTE, START_DROPPED_NOTE } from "./state";
import { FakeBuilderSurface } from "./testSurface";

const canonical = (smiles: string) => OCL.Molecule.fromSmiles(smiles).toIsomericSmiles();
const ETHYL_ACETATE = canonical("CCOC(C)=O");
const ACETONE = canonical("CC(C)=O");
const CYCLOHEXANONE = canonical("O=C1CCCCC1");

/** A molecule as SMILES paste makes it (a stated E/Z is drawn by its geometry). */
const pasted = (smiles: string, id = "m"): MoleculeObject => ({
  ...createSmilesMolecule(emptyGameDocument("paste"), { x: 120, y: 120 }, depictSmiles2D(smiles, { openUnspecifiedDoubleBonds: true }), smiles,
    SMILES_PASTE_SOURCE, { openUnspecifiedDoubleBonds: true }),
  id
});

/** SMILES paste through OpenChemLib's depiction (the app's own path is a Worker). */
const oclDeps: SmilesPasteDeps = {
  async depict(smiles) {
    try {
      OCL.Molecule.fromSmiles(smiles);
    } catch {
      return undefined;
    }
    return { depiction: depictSmiles2D(smiles, { openUnspecifiedDoubleBonds: true }) };
  }
};

class MemoryStorage implements Storage {
  data = new Map<string, string>();
  failWith?: Error;
  get length() { return this.data.size; }
  clear() { this.data.clear(); }
  getItem(key: string) { return this.data.get(key) ?? null; }
  key(index: number) { return [...this.data.keys()][index] ?? null; }
  removeItem(key: string) { this.data.delete(key); }
  setItem(key: string, value: string) {
    if (this.failWith) throw this.failWith;
    this.data.set(key, value);
  }
}

const NAMES: Record<string, string> = { [ETHYL_ACETATE]: "ethyl acetate", [ACETONE]: "acetone", [CYCLOHEXANONE]: "cyclohexanone" };

interface Mounted {
  page: BuilderPage;
  surface: FakeBuilderSurface;
  root: HTMLElement;
  downloads: string[];
  storage: MemoryStorage | undefined;
}

let mounted: Mounted[] = [];
afterEach(() => {
  for (const entry of mounted) entry.page.dispose();
  mounted = [];
  document.body.replaceChildren();
});

async function mount(options: Partial<BuilderDeps> & { storage?: MemoryStorage | undefined; keepStorage?: boolean } = {}): Promise<Mounted> {
  const root = document.createElement("main");
  document.body.append(root);
  const downloads: string[] = [];
  let surface: FakeBuilderSurface | undefined;
  const storage = "storage" in options ? options.storage : new MemoryStorage();
  const page = mountBuilder(root, {
    async createSurface(_host, initialDocument) {
      surface = new FakeBuilderSurface(initialDocument);
      return surface;
    },
    nameLookup: { lookup: async smiles => NAMES[smiles] },
    smilesPasteDeps: async () => oclDeps,
    download: text => downloads.push(text),
    confirm: () => true,
    saveDelayMs: 0,
    ...options,
    storage
  });
  await page.ready;
  await page.settle();
  const entry = { page, surface: surface!, root, downloads, storage: storage as MemoryStorage | undefined };
  mounted.push(entry);
  return entry;
}

const byId = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
/** A promise the test resolves when it chooses. */
function gate<T = void>() {
  let open!: (value: T) => void;
  const promise = new Promise<T>(resolve => { open = resolve; });
  return { promise, open };
}
const click = async (page: BuilderPage, target: Element) => {
  (target as HTMLElement).click();
  await page.settle();
};
const tiles = () => [...document.querySelectorAll<HTMLElement>(".b-tile")];
const tileOf = (page: BuilderPage, objectId: string) => {
  const problem = Object.values(page.state.problems).find(entry => entry.objectId === objectId)!;
  return document.querySelector<HTMLElement>(`.b-tile[data-problem-id="${problem.id}"]`)!;
};
const type = (input: HTMLInputElement, value: string) => {
  input.value = value;
  input.dispatchEvent(new Event("input", { bubbles: true }));
};

/** Put molecules on the canvas as if drawn or imported. */
function place(surface: FakeBuilderSurface, ...smiles: string[]): string[] {
  const result = surface.appendDrawing(smiles.map(entry => pasted(entry)), "test");
  if (!result.appended) throw new Error(result.reason);
  return result.objectIds;
}

async function next(page: BuilderPage) {
  await click(page, byId("b-next"));
  expect(page.step).toBe(2);
}

function pasteEvent(target: EventTarget, data: { text?: string; png?: Uint8Array }) {
  const event = new Event("paste", { bubbles: true, cancelable: true }) as ClipboardEvent;
  const items = data.png ? [{ kind: "file", type: "image/png", getAsFile: () => new File([data.png! as Uint8Array<ArrayBuffer>], "clip.png", { type: "image/png" }) }] : [];
  Object.defineProperty(event, "clipboardData", { value: { getData: (kind: string) => (kind === "text/plain" ? data.text ?? "" : ""), items } });
  target.dispatchEvent(event);
  return event;
}

describe("step 1: structures", () => {
  it("says how to paste in one line that names no drawing program but ChemDraft, and what drawn alkenes state", async () => {
    await mount();
    expect(byId("b-paste-help").textContent).toBe(PASTE_HELP);
    expect(PASTE_HELP).toContain("Edit > Copy As > SMILES");
    expect(document.body.textContent).toMatch(/double bond drawn on the canvas states E or Z/);
  });

  it("leads with the owner's words: draw, paste or upload up to the limit, arranged as you like, set the rest next", async () => {
    await mount();
    expect(MAX_BUILDER_PROBLEMS).toBe(60);
    expect(byId("b-step1-lead").textContent).toBe(STEP1_LEAD);
    expect(byId("b-step1-lead").textContent).toBe(
      "Draw, paste or upload all the molecules you'd like (up to 60). They don't need to be neatly arranged; just draw them as you want them to be. On the next page you can set, for each molecule, where its fragments form, its name and its time limit."
    );
  });

  it("says on Step 2 where the downloaded structures.js goes, linking the game's root page", async () => {
    await mount();
    const upload = byId("b-step2-upload");
    expect(upload.closest("#b-step2")).not.toBeNull();
    expect(upload.textContent).toBe(
      "Done downloads a file, structures.js. To play your problem set, open game.chemdraft.ai, open Options (the gear), press Load structures.js and pick that file."
    );
    const links = upload.querySelectorAll("a");
    expect(links).toHaveLength(1);
    expect(links[0]!.getAttribute("href")).toBe("/");
    expect(links[0]!.textContent).toBe("game.chemdraft.ai");
    expect(byId("b-step2").textContent).toContain("Tap a single bond to cut it or join it again");
    const instructions = [...byId("b-step2").querySelectorAll("p")].find(paragraph => paragraph.textContent?.startsWith("Tap a single bond"));
    expect(instructions?.nextElementSibling).toBe(upload);
    expect(upload.compareDocumentPosition(byId("b-levels"))).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  it("puts up its own scroll indicators for the cut view and the page, outside the editor, and takes them down on dispose", async () => {
    const { page } = await mount();
    const indicators = () => [...document.querySelectorAll<HTMLElement>(`.${SCROLL_INDICATOR_CLASS}`)];
    expect(indicators().length).toBeGreaterThanOrEqual(2);
    expect(indicators().some(element => element.parentElement === byId("b-zoom-view").parentElement)).toBe(true);
    for (const element of indicators()) {
      expect(element.getAttribute("aria-hidden")).toBe("true");
      expect(element.style.pointerEvents).toBe("none");
      expect(byId("b-editor").contains(element)).toBe(false);
      // Nothing to show: jsdom lays nothing out, so nothing overflows.
      expect(element.hidden).toBe(true);
    }
    page.dispose();
    mounted = mounted.filter(entry => entry.page !== page);
    expect(indicators()).toHaveLength(0);
  });

  it("keeps Next disabled with its reason until there is a molecule", async () => {
    const { surface, page } = await mount();
    expect(byId<HTMLButtonElement>("b-next").disabled).toBe(true);
    expect(byId("b-next-reason").textContent).toBe("Add a molecule to the canvas first.");
    place(surface, "CCO");
    await page.settle();
    expect(byId<HTMLButtonElement>("b-next").disabled).toBe(false);
  });

  it("adds pasted SMILES as one undo step per import, and undo removes it", async () => {
    const { surface, page } = await mount();
    byId<HTMLTextAreaElement>("b-paste-box").value = "CCOC(C)=O ethyl acetate\nCC(=O)c1ccccc1";
    await click(page, byId("b-paste-add"));
    expect(surface.appendLabels).toEqual(["Add SMILES"]);
    // Each molecule on a page of its own, so the editor places each clear of the others.
    expect(surface.appendSources).toEqual(["pages:2"]);
    expect(byId("b-import-report").textContent).toContain("2 molecules added");
    expect(byId<HTMLTextAreaElement>("b-paste-box").value).toBe("");
    await click(page, byId("b-undo"));
    expect(surface.canClear).toBe(false);
    await click(page, byId("b-redo"));
    expect(surface.canClear).toBe(true);
  });

  it("takes a paste in the paste box or on the canvas, and leaves every other text field's paste alone", async () => {
    const { surface, page } = await mount();
    const box = byId("b-paste-box");
    box.focus();
    const event = pasteEvent(box, { text: "CC(C)=O" });
    await page.settle();
    expect(event.defaultPrevented).toBe(true);
    expect(surface.appendLabels).toEqual(["Paste structures"]);
    // On the canvas: a press there, then a paste that reaches the page's body.
    byId("b-editor").dispatchEvent(new Event("pointerdown", { bubbles: true }));
    pasteEvent(document.body, { text: "CCO" });
    await page.settle();
    expect(surface.appendLabels).toHaveLength(2);
    // Elsewhere (a press outside the canvas): not taken.
    byId("b-paste-help").dispatchEvent(new Event("pointerdown", { bubbles: true }));
    const outside = pasteEvent(document.body, { text: "CCO" });
    await page.settle();
    expect(outside.defaultPrevented).toBe(false);
    expect(surface.appendLabels).toHaveLength(2);
  });

  it("refuses a paste from another drawing program with the one line", async () => {
    const { surface, page } = await mount();
    const foreign = '<?xml version="1.0"?><CDXML><page><fragment><n id="1" p="0 0"/></fragment></page></CDXML>';
    pasteEvent(byId("b-paste-box"), { text: foreign });
    await page.settle();
    expect(surface.appendLabels).toEqual([]);
    expect(byId("b-import-report").textContent).toContain(FOREIGN_PASTE);
  });

  it("says when a pasted picture has no ChemDraft drawing in it", async () => {
    const { surface, page } = await mount();
    const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82]);
    pasteEvent(byId("b-paste-box"), { png });
    await page.settle();
    expect(surface.appendLabels).toEqual([]);
    expect(byId("b-import-report").textContent).toMatch(/Copy As > SMILES/);
  });

  it("uploads a file, one undo step per file", async () => {
    const { surface, page } = await mount();
    let document = emptyGameDocument("upload");
    document = applyPatch(document, { op: "addObject", pageId: document.pages[0].id, object: pasted("CCOC(C)=O", "u1") });
    document = applyPatch(document, { op: "addObject", pageId: document.pages[0].id, object: pasted("CC(C)=O", "u2") });
    const input = byId<HTMLInputElement>("b-file");
    const file = new File([JSON.stringify(document)], "set.chemdraft");
    Object.defineProperty(input, "files", { value: [file], configurable: true });
    input.dispatchEvent(new Event("change"));
    await page.settle();
    expect(surface.appendLabels).toEqual(["Add set.chemdraft"]);
    expect(byId("b-import-report").textContent).toContain("set.chemdraft: 2 molecules added");
  });

  it("puts H after C and before N, and exports an explicitly drawn H as the [H] import paths do", async () => {
    const { surface, page, downloads } = await mount();
    const tools = [...document.querySelectorAll<HTMLButtonElement>("[data-builder-tool]")].map(button => button.dataset.builderTool);
    expect(tools.indexOf("atom-H")).toBe(tools.indexOf("atom-C") + 1);
    expect(tools.indexOf("atom-H")).toBe(tools.indexOf("atom-N") - 1);
    await click(page, document.querySelector<HTMLButtonElement>('[data-builder-tool="atom-H"]')!);
    expect(surface.tool).toBe("atom-H");

    const empty = createEmptyDocument();
    const drawn = nativeMolecule(empty, "drawn-h", [
      { id: "c1", element: "C", x: 250, y: 250, formalCharge: 0 },
      { id: "c2", element: "C", x: 272, y: 250, formalCharge: 0 },
      { id: "o", element: "O", x: 294, y: 250, formalCharge: 0 },
      { id: "h", element: "H", x: 316, y: 250, formalCharge: 0 }
    ], [
      { id: "b1", fromAtomId: "c1", toAtomId: "c2", order: "single" },
      { id: "b2", fromAtomId: "c2", toAtomId: "o", order: "single" },
      { id: "b3", fromAtomId: "o", toAtomId: "h", order: "single" }
    ]);
    expect(surface.appendDrawing([drawn], "test").appended).toBe(true);
    await next(page);
    expect(Object.values(page.state.problems)[0]!.smiles).toBe(canonical("CCO"));
    type(tiles()[0]!.querySelector<HTMLInputElement>(".b-name")!, "ethanol");
    await click(page, byId("b-done"));
    expect(downloads).toHaveLength(1);
    const bank = parseStructuresFile(downloads[0]!);
    expect(bank.notices).toEqual([]);
    const problem = bank.levels[0]!.problems[0]!;
    expect(problem.smiles).toBe(canonical("CCO"));
    expect(fragmentsForProblem(problem).some(fragment => fragment.atoms.some(atom => atom.element === "O" && atom.hCount === 1))).toBe(true);
  });

  it("refuses H2 drawn with the H tool with the hydrogen-only reason", async () => {
    const { surface, page } = await mount();
    const empty = createEmptyDocument();
    const drawn = nativeMolecule(empty, "drawn-h2", [
      { id: "h1", element: "H", x: 250, y: 250, formalCharge: 0 },
      { id: "h2", element: "H", x: 272, y: 250, formalCharge: 0 }
    ], [{ id: "b1", fromAtomId: "h1", toAtomId: "h2", order: "single" }]);
    expect(surface.appendDrawing([drawn], "test").appended).toBe(true);
    await next(page);
    expect(Object.values(page.state.problems)[0]!.refusal).toBe(HYDROGEN_ONLY_REFUSAL);
    expect(tiles()[0]!.querySelector(".b-refusal")!.textContent).toBe(HYDROGEN_ONLY_REFUSAL);
  });
});

describe("step 2: problems", () => {
  it("shows one tile per molecule with its name filled in; duplicates stay two problems", async () => {
    const { surface, page } = await mount();
    place(surface, "CCOC(C)=O", "CCOC(C)=O", "CC(C)=O");
    await next(page);
    expect(tiles()).toHaveLength(3);
    expect(tiles().map(tile => tile.querySelector<HTMLInputElement>(".b-name")!.value)).toEqual(["ethyl acetate", "ethyl acetate", "acetone"]);
    expect(new Set(Object.values(page.state.problems).map(problem => problem.objectId)).size).toBe(3);
    expect(surface.active).toBe(false);
  });

  it("refuses a tap on a pi bond and says why; a single-bond tap cuts and moves Start here", async () => {
    const { surface, page } = await mount();
    const [id] = place(surface, "CCOC(C)=O");
    await next(page);
    const tile = tileOf(page, id!);
    const problem = () => Object.values(page.state.problems)[0]!;
    const before = [...problem().cuts];
    const target = OCL.Molecule.fromSmiles(ETHYL_ACETATE);
    const double = Array.from({ length: target.getAllBonds() }, (_, bond) => bond).find(bond => target.getBondOrder(bond) === 2)!;
    tile.querySelector<SVGElement>(`[data-bond="${double}"]`)!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await page.settle();
    expect(tile.querySelector(".b-tile-status")!.textContent).toContain(NOT_SINGLE);
    expect(problem().cuts).toEqual(before);
    const single = cuttableBonds(ETHYL_ACETATE).find(bond => before.includes(bond))!;
    tileOf(page, id!).querySelector<SVGElement>(`[data-bond="${single}"]`)!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await page.settle();
    expect(problem().cuts).toEqual(before.filter(bond => bond !== single));
    expect(tileOf(page, id!).querySelector(".b-tile-status")!.textContent).not.toContain(NOT_SINGLE);
    expect(tileOf(page, id!).querySelector(`[data-bond="${single}"]`)!.getAttribute("aria-pressed")).toBe("false");
    expect(tileOf(page, id!).querySelector(".b-start-label")?.textContent).toBe("Start here");
  });

  it("starts diethylamine at N after an atom tap, keeps that start through cut/join, and exports it first", async () => {
    const { surface, page, downloads } = await mount();
    const [id] = place(surface, "CCNCC");
    await next(page);
    const smiles = canonical("CCNCC");
    const molecule = cutTarget(smiles).molecule;
    const nitrogen = Array.from({ length: molecule.getAllAtoms() }, (_, atom) => atom).find(atom => molecule.getAtomLabel(atom) === "N")!;
    const problem = () => Object.values(page.state.problems)[0]!;
    const expectedPieces = () => piecesText(fragmentsStartingAtAtom(fragmentsForCuts(smiles, problem().cuts), nitrogen));
    tileOf(page, id!).querySelector<SVGElement>(`[data-atom="${nitrogen}"]`)!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await page.settle();
    expect(problem().startAtom).toBe(nitrogen);
    expect(tileOf(page, id!).querySelector(`[data-atom="${nitrogen}"]`)!.getAttribute("aria-pressed")).toBe("true");
    expect(tileOf(page, id!).querySelector(".b-pieces")!.textContent).toBe(expectedPieces());
    expect(tileOf(page, id!).querySelector(".b-pieces")!.textContent).toContain("*N*");

    const bond = problem().cuts.find(cut => [molecule.getBondAtom(0, cut), molecule.getBondAtom(1, cut)].includes(nitrogen))!;
    const beforeJoin = tileOf(page, id!).querySelector(".b-pieces")!.textContent;
    tileOf(page, id!).querySelector<SVGElement>(`[data-bond="${bond}"]`)!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await page.settle();
    expect(problem().cuts).not.toContain(bond);
    expect(problem().startAtom).toBe(nitrogen);
    expect(tileOf(page, id!).querySelector(".b-pieces")!.textContent).toBe(expectedPieces());
    expect(tileOf(page, id!).querySelector(".b-pieces")!.textContent).not.toBe(beforeJoin);

    tileOf(page, id!).querySelector<SVGElement>(`[data-bond="${bond}"]`)!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await page.settle();
    expect(problem().cuts).toContain(bond);
    expect(tileOf(page, id!).querySelector(".b-pieces")!.textContent).toBe(expectedPieces());
    expect(tileOf(page, id!).querySelector(".b-pieces")!.textContent).toBe(beforeJoin);

    type(tileOf(page, id!).querySelector<HTMLInputElement>(".b-name")!, "diethylamine");
    await click(page, byId("b-done"));
    expect(downloads).toHaveLength(1);
    expect(downloads[0]).not.toContain("startAtom");
    const bank = parseStructuresFile(downloads[0]!);
    expect(bank.notices).toEqual([]);
    const read = bank.levels[0]!.problems[0]!;
    const fragments = fragmentsForProblem(read);
    expect(fragments[0]!.atoms.some(atom => atom.element === "N" && atom.hCount === 1)).toBe(true);
    expect(suggestedStartFragment(read, fragments)).toBe(0);
  });

  it("chooses Start here atoms with Space on a card and Enter in Zoom, keeping keyboard focus", async () => {
    const { surface, page } = await mount();
    const [id] = place(surface, "CCNCC");
    await next(page);
    const molecule = cutTarget(canonical("CCNCC")).molecule;
    const nitrogen = Array.from({ length: molecule.getAllAtoms() }, (_, atom) => atom).find(atom => molecule.getAtomLabel(atom) === "N")!;
    const problem = () => Object.values(page.state.problems)[0]!;
    const cardAtom = tileOf(page, id!).querySelector<SVGElement>(`[data-atom="${nitrogen}"]`)!;
    cardAtom.focus();
    const cardKey = new KeyboardEvent("keydown", { key: " ", bubbles: true, cancelable: true });
    cardAtom.dispatchEvent(cardKey);
    await page.settle();
    expect(cardKey.defaultPrevented).toBe(true);
    expect(problem().startAtom).toBe(nitrogen);
    expect(document.activeElement).toBe(tileOf(page, id!).querySelector(`[data-atom="${nitrogen}"]`));

    await click(page, tileOf(page, id!).querySelector<HTMLButtonElement>(".b-zoom-open")!);
    const carbon = Array.from({ length: molecule.getAllAtoms() }, (_, atom) => atom).find(atom => molecule.getAtomLabel(atom) === "C")!;
    const zoomAtom = byId("b-zoom-view").querySelector<SVGElement>(`[data-atom="${carbon}"]`)!;
    zoomAtom.focus();
    const zoomKey = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });
    zoomAtom.dispatchEvent(zoomKey);
    await page.settle();
    expect(zoomKey.defaultPrevented).toBe(true);
    expect(problem().startAtom).toBe(carbon);
    expect(document.activeElement).toBe(byId("b-zoom-view").querySelector(`[data-atom="${carbon}"]`));
    expect(byId("b-zoom-view").querySelector(`[data-atom="${carbon}"]`)!.getAttribute("aria-pressed")).toBe("true");
  });

  it("cuts a ring bond by keyboard, and refuses cuts the game could not join", async () => {
    const { surface, page } = await mount();
    const [id] = place(surface, "CC1CCCCC1");
    await next(page);
    const smiles = canonical("CC1CCCCC1");
    const problem = () => Object.values(page.state.problems)[0]!;
    const ring = OCL.Molecule.fromSmiles(smiles);
    // The defaults cut every bond; join one ring bond, then cut it again (a single ring cut), by keyboard.
    const ringBond = cuttableBonds(smiles).find(bond => ring.isRingBond(bond) && problem().cuts.includes(bond))!;
    expect(ringBond).toBeDefined();
    const press = async () => {
      tileOf(page, id!).querySelector<SVGElement>(`[data-bond="${ringBond}"]`)!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
      await page.settle();
    };
    await press();
    expect(problem().cuts).not.toContain(ringBond);
    expect(tileOf(page, id!).querySelector(`[data-bond="${ringBond}"]`)!.getAttribute("aria-pressed")).toBe("false");
    await press();
    expect(problem().cuts).toContain(ringBond);
    expect(tileOf(page, id!).querySelector(`[data-bond="${ringBond}"]`)!.getAttribute("aria-pressed")).toBe("true");
    // A tap the faithful check refuses keeps the cuts and says why.
    const refusedBond = cuttableBonds(smiles).find(bond => {
      const result = toggleCut(smiles, problem().cuts, bond);
      return !result.ok && result.reason === CANNOT_JOIN;
    });
    if (refusedBond !== undefined) {
      const cuts = [...problem().cuts];
      tileOf(page, id!).querySelector<SVGElement>(`[data-bond="${refusedBond}"]`)!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      await page.settle();
      expect(problem().cuts).toEqual(cuts);
      expect(tileOf(page, id!).querySelector(".b-tile-status")!.textContent).toContain(CANNOT_JOIN);
    }
  });

  it("never lets a name lookup overwrite a typed name, and drops a late result", async () => {
    let resolve!: (name: string | undefined) => void;
    const lookup: NameLookup = { lookup: () => new Promise(done => { resolve = done; }) };
    const { surface, page } = await mount({ nameLookup: lookup });
    place(surface, "CCOC(C)=O");
    byId("b-next").click();
    for (let i = 0; i < 20 && page.step !== 2; i++) await new Promise(done => setTimeout(done, 5));
    const input = tiles()[0]!.querySelector<HTMLInputElement>(".b-name")!;
    type(input, "My ester");
    resolve("ethyl acetate");
    await page.settle();
    expect(input.value).toBe("My ester");
    expect(Object.values(page.state.problems)[0]!.name).toBe("My ester");
    // Back and on again: an edited name is never looked up again.
    await click(page, byId("b-back"));
    await next(page);
    expect(tiles()[0]!.querySelector<HTMLInputElement>(".b-name")!.value).toBe("My ester");
  });

  it("leaves the name empty when the lookup misses, with no error", async () => {
    const { surface, page } = await mount({ nameLookup: { lookup: async () => undefined } });
    place(surface, "CCCCOC(C)=O");
    await next(page);
    expect(tiles()[0]!.querySelector<HTMLInputElement>(".b-name")!.value).toBe("");
    expect(byId("b-notice").hidden).toBe(true);
  });

  it("keeps every edit going Back and on again, and for a deleted molecule imported again", async () => {
    const { surface, page } = await mount();
    const [ester, ketone] = place(surface, "CCOC(C)=O", "CC(C)=O");
    await next(page);
    const tile = tileOf(page, ester!);
    type(tile.querySelector<HTMLInputElement>(".b-hint")!, "An ester");
    type(tile.querySelector<HTMLInputElement>(".b-time")!, "40");
    const cut = Object.values(page.state.problems).find(problem => problem.objectId === ester)!.cuts[0]!;
    tile.querySelector<SVGElement>(`[data-bond="${cut}"]`)!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await page.settle();
    const edited = structuredClone(Object.values(page.state.problems).find(problem => problem.objectId === ester)!);
    await click(page, byId("b-back"));
    expect(page.step).toBe(1);
    expect(surface.active).toBe(true);
    await next(page);
    const again = Object.values(page.state.problems).find(problem => problem.objectId === ester)!;
    expect([again.id, again.hint, again.timeLimit, again.cuts]).toEqual([edited.id, "An ester", "40", edited.cuts]);
    expect(tileOf(page, ester!).querySelector<HTMLInputElement>(".b-hint")!.value).toBe("An ester");
    // Delete the ester and paste it again: a new object with the same chemistry takes the edits.
    await click(page, byId("b-back"));
    surface.erase(ester!);
    const [copy] = place(surface, "CCOC(C)=O");
    await next(page);
    const restored = Object.values(page.state.problems).find(problem => problem.objectId === copy)!;
    expect([restored.id, restored.hint, restored.cuts]).toEqual([edited.id, "An ester", edited.cuts]);
    expect(Object.values(page.state.problems).map(problem => problem.objectId).sort()).toEqual([copy, ketone].sort());
  });

  it("refuses a drawn E/Z alkene with its reason, and plays it without E/Z only on the tutor's click", async () => {
    const { surface, page } = await mount();
    const [alkene] = place(surface, "C/C=C/C");
    await next(page);
    const tile = tileOf(page, alkene!);
    expect(tile.textContent).toContain(STEREO_REFUSAL);
    expect(tile.querySelector<HTMLElement>(".b-fields")!.hidden).toBe(true);
    const button = [...tile.querySelectorAll("button")].find(entry => entry.textContent === "Play without E/Z")!;
    expect(button).toBeDefined();
    // Done refuses the set while it is refused.
    await click(page, byId("b-done"));
    expect(byId("b-done-report").textContent).toContain("Not downloaded yet");
    await click(page, button);
    const problem = Object.values(page.state.problems)[0]!;
    expect(problem.smiles).toBe("CC=CC");
    expect(tileOf(page, alkene!).querySelector(".b-tile-status")!.textContent).toContain("E/Z removed by you");
    // Back and on again keeps the choice.
    await click(page, byId("b-back"));
    await next(page);
    expect(Object.values(page.state.problems)[0]!.smiles).toBe("CC=CC");
    expect(tileOf(page, alkene!).querySelector(".b-tile-status")!.textContent).toContain("E/Z removed by you");
  });

  it("offers Play without stereo for a wedge", async () => {
    const { surface, page } = await mount();
    const [alcohol] = place(surface, "C[C@H](O)CC");
    await next(page);
    const tile = tileOf(page, alcohol!);
    const button = [...tile.querySelectorAll("button")].find(entry => entry.textContent === "Play without stereo");
    expect(button).toBeDefined();
    await click(page, button!);
    expect(Object.values(page.state.problems)[0]!.smiles).toBe(canonical("CC(O)CC"));
    expect(tileOf(page, alcohol!).querySelector(".b-tile-status")!.textContent).toContain("Stereo removed by you");
  });

  it("moves problems with the buttons and the level select, across levels; an empty level can be removed", async () => {
    const { surface, page } = await mount();
    const [a, b] = place(surface, "CCOC(C)=O", "CC(C)=O");
    await next(page);
    await click(page, byId("b-add-level"));
    expect(document.querySelectorAll(".b-level")).toHaveLength(2);
    const order = () => page.state.levels.map(level => level.problemIds.map(id => page.state.problems[id]!.objectId));
    expect(order()).toEqual([[a, b], []]);
    await click(page, tileOf(page, a!).querySelector(".b-down")!);
    expect(order()).toEqual([[b, a], []]);
    await click(page, tileOf(page, a!).querySelector(".b-down")!);
    expect(order()).toEqual([[b], [a]]);
    expect(tileOf(page, a!).closest(".b-level")).toBe(document.querySelectorAll(".b-level")[1]);
    expect(tileOf(page, a!).querySelector<HTMLButtonElement>(".b-down")!.disabled).toBe(true);
    await click(page, tileOf(page, a!).querySelector(".b-up")!);
    expect(order()).toEqual([[b, a], []]);
    const select = tileOf(page, b!).querySelector<HTMLSelectElement>(".b-level-select")!;
    select.value = "1";
    select.dispatchEvent(new Event("change"));
    expect(order()).toEqual([[a], [b]]);
    await click(page, byId("b-add-level"));
    const third = document.querySelectorAll<HTMLElement>(".b-level")[2]!;
    expect(third.querySelector<HTMLButtonElement>(".b-remove-level")!.hidden).toBe(false);
    expect(document.querySelectorAll<HTMLElement>(".b-level")[0]!.querySelector<HTMLButtonElement>(".b-remove-level")!.hidden).toBe(true);
    await click(page, third.querySelector(".b-remove-level")!);
    expect(page.state.levels).toHaveLength(2);
    const title = document.querySelectorAll<HTMLElement>(".b-level")[1]!.querySelector<HTMLInputElement>(".b-level-title input")!;
    type(title, "Ketones");
    expect(page.state.levels[1]!.title).toBe("Ketones");
  });
});

describe("done", () => {
  it("downloads exactly the checked text, which the game reads with zero notices", async () => {
    const { surface, page, downloads } = await mount();
    place(surface, "CCOC(C)=O", "CC(C)=O", "O=C1CCCCC1", "C/C=C/C");
    await next(page);
    const alkene = tiles().find(tile => tile.textContent!.includes(STEREO_REFUSAL))!;
    await click(page, [...alkene.querySelectorAll("button")].find(entry => entry.textContent === "Play without E/Z")!);
    type(alkene.querySelector<HTMLInputElement>(".b-name")!, "but-2-ene");
    await click(page, byId("b-add-level"));
    await click(page, tiles()[3]!.querySelector(".b-down")!);
    type(tiles()[0]!.querySelector<HTMLInputElement>(".b-hint")!, "  Fruity smell  ");
    type(tiles()[1]!.querySelector<HTMLInputElement>(".b-time")!, "40");
    await click(page, byId("b-done"));
    expect(byId("b-done-report").textContent).toContain("structures.js is ready: 2 levels, 4 problems. The game reads it with no notices. If your browser did not save it, press Done again.");
    expect(downloads).toHaveLength(1);
    const text = downloads[0]!;
    const bank = parseStructuresFile(text);
    expect(bank.notices).toEqual([]);
    expect(bank.levels.map(level => level.problems.length)).toEqual([3, 1]);
    const check = checkBuilderSet(builderSetOf(page.state).set);
    expect(check.ok && check.text).toBe(text);
    expect(bank.levels[0]!.problems[0]!.hint).toBe("Fruity smell");
    expect(bank.levels[0]!.problems[1]!.timeLimit).toBe(40);
    for (const problem of bank.levels.flatMap(level => level.problems)) {
      expect(problem.fragmentsError).toBeUndefined();
      expect(problem.fragments?.length).toBeGreaterThan(0);
    }
    const report = byId("b-done-report").textContent!;
    for (const line of DONE_HOW_TO) expect(report).toContain(line);
    await click(page, [...byId("b-done-report").querySelectorAll("button")].find(entry => entry.textContent === "Download again")!);
    expect(downloads).toEqual([text, text]);
  });

  it("refuses to download with a missing name or a bad time limit, and marks the tile", async () => {
    const { surface, page, downloads } = await mount({ nameLookup: { lookup: async () => undefined } });
    place(surface, "CCOC(C)=O", "CC(C)=O");
    await next(page);
    type(tiles()[1]!.querySelector<HTMLInputElement>(".b-name")!, "acetone");
    type(tiles()[1]!.querySelector<HTMLInputElement>(".b-time")!, "-3");
    await click(page, byId("b-done"));
    expect(downloads).toEqual([]);
    expect(byId("b-done-report").textContent).toMatch(/name/i);
    expect(tiles()[1]!.querySelector(".b-tile-issues")!.textContent).toMatch(/time limit/);
    expect(tiles()[0]!.querySelector(".b-tile-issues")!.textContent).toMatch(/name/i);
  });

});

describe("the draft", () => {
  it("comes back after a reload, with the drawing, the step and every edit", async () => {
    const storage = new MemoryStorage();
    const first = await mount({ storage });
    const [ester] = place(first.surface, "CCOC(C)=O", "CC(C)=O");
    await first.page.settle();
    await next(first.page);
    type(tileOf(first.page, ester!).querySelector<HTMLInputElement>(".b-hint")!, "Smells of pear drops");
    type(tileOf(first.page, ester!).querySelector<HTMLInputElement>(".b-name")!, "Ethyl ethanoate");
    const cut = first.page.state.problems[Object.keys(first.page.state.problems)[0]!]!.cuts[0]!;
    tileOf(first.page, ester!).querySelector<SVGElement>(`[data-bond="${cut}"]`)!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await click(first.page, byId("b-add-level"));
    await first.page.settle();
    const saved = structuredClone(first.page.state);
    const savedDocument = first.surface.document as ChemDraftDocument;
    first.page.dispose();
    mounted = [];
    document.body.replaceChildren();

    const second = await mount({ storage });
    expect(second.surface.document).toEqual(savedDocument);
    expect(second.page.step).toBe(2);
    expect(second.page.state.levels).toEqual(saved.levels);
    for (const [id, problem] of Object.entries(saved.problems)) {
      const back = second.page.state.problems[id]!;
      expect([back.objectId, back.name, back.nameEdited, back.hint, back.cuts, back.timeLimit]).toEqual([problem.objectId, problem.name, problem.nameEdited, problem.hint, problem.cuts, problem.timeLimit]);
    }
    expect(tileOf(second.page, ester!).querySelector<HTMLInputElement>(".b-hint")!.value).toBe("Smells of pear drops");
    expect(byId("b-notice").textContent).toContain("Your saved draft is back.");
  });

  it("keeps a Step 1 draft's edits until Next reads the canvas again", async () => {
    const storage = new MemoryStorage();
    const first = await mount({ storage });
    const [ester] = place(first.surface, "CCOC(C)=O");
    await next(first.page);
    expect(byId("b-step1").classList.contains("b-away")).toBe(true);
    expect(byId("b-step1").hasAttribute("inert")).toBe(true);
    type(tileOf(first.page, ester!).querySelector<HTMLInputElement>(".b-hint")!, "Pear drops");
    await click(first.page, byId("b-back"));
    expect(byId("b-step1").classList.contains("b-away")).toBe(false);
    await first.page.settle();
    first.page.dispose();
    mounted = [];
    document.body.replaceChildren();

    const second = await mount({ storage });
    expect(second.page.step).toBe(1);
    expect(tiles()).toHaveLength(0);
    await next(second.page);
    expect(tileOf(second.page, ester!).querySelector<HTMLInputElement>(".b-hint")!.value).toBe("Pear drops");
  });

  it("discards a corrupt draft with a message", async () => {
    const storage = new MemoryStorage();
    storage.data.set(DRAFT_KEY, '{"format":"chemdraft-builder-draft.v1","step":2');
    const { page } = await mount({ storage });
    expect(page.step).toBe(1);
    expect(byId("b-notice").textContent).toContain(CORRUPT_DRAFT_NOTICE);
    expect(storage.data.has(DRAFT_KEY)).toBe(false);
  });

  it("discards a draft whose levels list an unknown problem", async () => {
    const storage = new MemoryStorage();
    storage.data.set(DRAFT_KEY, JSON.stringify({ format: "chemdraft-builder-draft.v1", step: 1, levels: [{ id: "level-1", title: "L", problemIds: ["nope"] }], problems: [], nextId: 2 }));
    await mount({ storage });
    expect(byId("b-notice").textContent).toContain(CORRUPT_DRAFT_NOTICE);
  });

  it("says the draft will not survive a reload when storage is denied or full", async () => {
    const { surface, page } = await mount({ storage: undefined });
    expect(byId("b-notice").textContent).toContain(STORAGE_DENIED_NOTICE);
    place(surface, "CCO");
    await page.settle();
    page.dispose();
    mounted = [];
    document.body.replaceChildren();
    const storage = new MemoryStorage();
    storage.failWith = Object.assign(new Error("exceeded the quota"), { name: "QuotaExceededError" });
    const full = await mount({ storage });
    place(full.surface, "CCO");
    await full.page.settle();
    expect(byId("b-notice").textContent).toContain(STORAGE_FULL_NOTICE);
  });

  it("starts over only after the tutor confirms", async () => {
    const confirm = vi.fn(() => false);
    const { surface, page, storage } = await mount({ confirm });
    place(surface, "CCO");
    await next(page);
    await page.settle();
    await click(page, byId("b-start-over"));
    expect(confirm).toHaveBeenCalledWith(START_OVER_QUESTION);
    expect(page.step).toBe(2);
    confirm.mockReturnValue(true);
    await click(page, byId("b-start-over"));
    expect(page.step).toBe(1);
    expect(surface.canClear).toBe(false);
    expect(Object.keys(page.state.problems)).toEqual([]);
    expect(tiles()).toHaveLength(0);
    // A page with nothing in it is saved as no draft.
    expect(storage!.getItem(DRAFT_KEY)).toBeNull();
  });
});

it("keeps default cuts that pass the faithful check (the tiles' starting state)", () => {
  expect(defaultCuts(ETHYL_ACETATE)?.cuts.length).toBeGreaterThan(0);
});

// ---------------------------------------------------------------------------------------------------------------
// Round 4: the design changes A to K (K is in build.test.ts, G in mark/markup.dom.test.ts).

const atom = (id: string, element: string, x: number, y: number, extra: Partial<MoleculeAtom> = {}): MoleculeAtom => ({ id, element, x, y, formalCharge: 0, ...extra });
const bond = (id: string, from: string, to: string, extra: Partial<MoleculeBond> = {}): MoleculeBond => ({ id, fromAtomId: from, toAtomId: to, order: "single", ...extra });

describe("A: Step 2 is built from a verified snapshot", () => {
  it("Next waits for an import under way and for the editor to publish it, with the editor off while it reads", async () => {
    const paste = gate();
    const { surface, page } = await mount({ smilesPasteDeps: async () => { await paste.promise; return oclDeps; } });
    place(surface, "CCOC(C)=O");
    surface.publishLater = 30;
    byId<HTMLTextAreaElement>("b-paste-box").value = "CC(C)=O";
    byId("b-paste-add").click();
    byId("b-next").click();
    await new Promise(done => setTimeout(done, 20));
    expect(page.step).toBe(1);
    expect(byId("b-next-reason").textContent).toBe(READING);
    paste.open();
    await page.settle();
    expect(page.step).toBe(2);
    expect(Object.values(page.state.problems).map(problem => problem.smiles).sort()).toEqual([ACETONE, ETHYL_ACETATE].sort());
    expect(surface.active).toBe(false);
    // Switched off before the snapshot was read, and never on again while Step 2 shows.
    expect(surface.activeLog).toEqual([false, false]);
  });

  it("Start over drops an import still under way", async () => {
    const paste = gate();
    const { surface, page } = await mount({ smilesPasteDeps: async () => { await paste.promise; return oclDeps; } });
    byId<HTMLTextAreaElement>("b-paste-box").value = "CC(C)=O";
    byId("b-paste-add").click();
    byId("b-start-over").click();
    paste.open();
    await page.settle();
    expect(surface.appendLabels).toEqual([]);
    expect(surface.canClear).toBe(false);
  });

  it("says Checking… on each tile, and keeps Done unavailable, until every tile's checks have answered", async () => {
    const checks = createBuilderChecks();
    const hold = gate();
    const held: BuilderChecks = { ...checks, defaultCuts: async (tile, smiles) => { await hold.promise; return checks.defaultCuts(tile, smiles); } };
    const { surface, page } = await mount({ checks: held });
    place(surface, "CCOC(C)=O", "CC(C)=O");
    byId("b-next").click();
    for (let i = 0; i < 50 && page.step !== 2; i++) await new Promise(done => setTimeout(done, 5));
    expect(page.step).toBe(2);
    for (const tile of tiles()) expect(tile.querySelector(".b-tile-status")!.textContent).toContain(CHECKING);
    expect(byId<HTMLButtonElement>("b-done").disabled).toBe(true);
    expect(byId("b-done-reason").textContent).toBe(DONE_WAITS);
    hold.open();
    await page.settle();
    for (const tile of tiles()) expect(tile.querySelector(".b-tile-status")!.textContent).not.toContain(CHECKING);
    expect(byId<HTMLButtonElement>("b-done").disabled).toBe(false);
    expect(Object.values(page.state.problems).every(problem => problem.cuts.length > 0)).toBe(true);
    checks.dispose();
  });
});

describe("B: drafts", () => {
  async function savedStep2(storage: MemoryStorage) {
    const first = await mount({ storage });
    const [ester, ketone] = place(first.surface, "CCOC(C)=O", "CC(C)=O");
    await next(first.page);
    type(tileOf(first.page, ester!).querySelector<HTMLInputElement>(".b-hint")!, "Pear drops");
    await first.page.settle();
    first.page.dispose();
    mounted = [];
    document.body.replaceChildren();
    return { ester: ester!, ketone: ketone! };
  }

  it("clears a draft the editor cannot reopen unchanged, says so in one line, and opens an empty editor; the next reload is clean", async () => {
    const storage = new MemoryStorage();
    await savedStep2(storage);
    const refusing = async (_host: HTMLElement, initial: ChemDraftDocument | undefined) => {
      if (initial) throw Object.assign(new Error("changed on the way in"), { name: DRAFT_RESTORE_REFUSED });
      return new FakeBuilderSurface();
    };
    const second = await mount({ storage, createSurface: refusing });
    expect(byId("b-notice").textContent).toBe(DRAFT_RESTORE_REFUSED_NOTICE);
    expect(second.page.step).toBe(1);
    expect(tiles()).toHaveLength(0);
    expect(Object.keys(second.page.state.problems)).toEqual([]);
    expect(byId("b-next-reason").textContent).toBe("Add a molecule to the canvas first.");
    const saved = storage.data.get(DRAFT_KEY);
    expect(saved === undefined || JSON.parse(saved).problems.length === 0).toBe(true);
    second.page.dispose();
    mounted = [];
    document.body.replaceChildren();
    await mount({ storage, createSurface: refusing });
    expect(byId("b-notice").textContent).not.toContain(EDITOR_FAILED);
    expect(byId("b-notice").textContent).not.toContain(DRAFT_RESTORE_REFUSED_NOTICE);
  });

  it("rebuilds a saved Step 2 from the document the editor published, and keeps Done unavailable until then", async () => {
    const storage = new MemoryStorage();
    const { ester, ketone } = await savedStep2(storage);
    const opened = gate();
    const root = document.createElement("main");
    document.body.append(root);
    let surface: FakeBuilderSurface | undefined;
    const page = mountBuilder(root, {
      async createSurface(_host, initial) {
        await opened.promise;
        // The editor publishes its own reading of the saved drawing: here, without the ketone.
        const published = { ...initial!, pages: initial!.pages.map(entry => ({ ...entry, objects: entry.objects.filter(object => object.id !== ketone) })) };
        surface = new FakeBuilderSurface(published);
        return surface;
      },
      nameLookup: { lookup: async smiles => NAMES[smiles] }, smilesPasteDeps: async () => oclDeps, download: () => undefined, confirm: () => true, saveDelayMs: 0, storage
    });
    mounted.push({ page, surface: undefined as unknown as FakeBuilderSurface, root, downloads: [], storage });
    expect(byId<HTMLButtonElement>("b-done").disabled).toBe(true);
    expect(byId("b-done-reason").textContent).toBe(DONE_RESTORING);
    expect(byId<HTMLButtonElement>("b-next").disabled).toBe(true);
    opened.open();
    await page.ready;
    await page.settle();
    expect(page.step).toBe(2);
    expect(Object.values(page.state.problems).map(problem => problem.objectId)).toEqual([ester]);
    expect(tileOf(page, ester).querySelector<HTMLInputElement>(".b-hint")!.value).toBe("Pear drops");
    expect(byId<HTMLButtonElement>("b-done").disabled).toBe(false);
    expect(surface!.active).toBe(false);
  });

  it("flushes an edit made just before pagehide, or before the page is hidden", async () => {
    const storage = new MemoryStorage();
    const { surface, page } = await mount({ storage, saveDelayMs: 60_000 });
    const [ester] = place(surface, "CCOC(C)=O");
    await next(page);
    await page.settle();
    type(tileOf(page, ester!).querySelector<HTMLInputElement>(".b-hint")!, "Pear drops");
    window.dispatchEvent(new Event("pagehide"));
    expect(JSON.parse(storage.data.get(DRAFT_KEY)!).problems[0].hint).toBe("Pear drops");
    type(tileOf(page, ester!).querySelector<HTMLInputElement>(".b-hint")!, "Nail varnish");
    Object.defineProperty(document, "visibilityState", { value: "hidden", configurable: true });
    try {
      document.dispatchEvent(new Event("visibilitychange"));
    } finally {
      delete (document as { visibilityState?: string }).visibilityState;
    }
    expect(JSON.parse(storage.data.get(DRAFT_KEY)!).problems[0].hint).toBe("Nail varnish");
  });
});

describe("C: count first", () => {
  it("refuses more than 60 molecules before reading or rendering anything", async () => {
    const lookup = vi.fn(async () => "x");
    const { surface, page } = await mount({ nameLookup: { lookup } });
    place(surface, ...Array.from({ length: 61 }, () => "CCO"));
    await click(page, byId("b-next"));
    expect(page.step).toBe(1);
    expect(byId("b-read-refusal").textContent).toBe(TOO_MANY_MOLECULES(61));
    expect(byId("b-read-refusal").hidden).toBe(false);
    expect(tiles()).toHaveLength(0);
    expect(Object.keys(page.state.problems)).toEqual([]);
    expect(lookup).not.toHaveBeenCalled();
    expect(surface.active).toBe(true);
  });
});

describe("D: brackets and append warnings", () => {
  it("refuses a canvas with a bracket drawn by hand, with the core's one line, and turns the editor back on", async () => {
    const { surface, page } = await mount();
    place(surface, "CCOC(C)=O");
    const drawn = surface.document!;
    const bracket = { id: "b1", type: "bracket", x: 0, y: 0, width: 10, height: 40 } as unknown as DocumentObject;
    surface.commit({ ...drawn, pages: drawn.pages.map((entry, index) => (index === 0 ? { ...entry, objects: [...entry.objects, bracket] } : entry)) });
    await click(page, byId("b-next"));
    expect(page.step).toBe(1);
    expect(byId("b-read-refusal").textContent).toContain(BRACKETS_REFUSAL);
    expect(tiles()).toHaveLength(0);
    expect(surface.activeLog).toEqual([false, true]);
    expect(surface.active).toBe(true);
  });

  it("shows the editor's warnings when it refuses an append, as when it accepts one", async () => {
    const { surface, page } = await mount();
    surface.refuseNext = { reason: "No clear spot is left on the page.", warnings: ["1 arrow was left out."] };
    byId<HTMLTextAreaElement>("b-paste-box").value = "CC(C)=O";
    await click(page, byId("b-paste-add"));
    const report = byId("b-import-report").textContent!;
    expect(report).toContain("not added. No clear spot is left on the page.");
    expect(report).toContain("1 arrow was left out.");
  });
});

describe("E: uploads keep the marks on their molecules", () => {
  it("appends a native tetramethylammonium with its charge mark, intact", async () => {
    const { surface, page } = await mount();
    const empty = createEmptyDocument();
    const drawn = nativeMolecule(empty, "quat",
      [atom("n", "N", 300, 300, { formalCharge: 1 }), atom("c1", "C", 300, 278), atom("c2", "C", 322, 300), atom("c3", "C", 300, 322), atom("c4", "C", 278, 300)],
      [bond("b1", "n", "c1"), bond("b2", "n", "c2"), bond("b3", "n", "c3"), bond("b4", "n", "c4")]);
    const molecule: MoleculeObject = { ...drawn, atoms: drawn.atoms.map(entry => (entry.element === "N" ? { ...entry, markCharge: 1 } : entry)) };
    const mark: ElectronMarkObject = {
      id: "plus", type: "electron-mark", markKind: "charge", charge: 1, x: 304, y: 288, width: 8, height: 8, rotation: 0, style: {},
      anchor: { kind: "atom", objectId: "quat", atomId: "n" }, atomAssociation: "explicit"
    };
    const file = new File([serializeDocument({ ...empty, pages: [{ ...empty.pages[0]!, objects: [molecule, mark] }] })], "quat.chemdraft");
    const input = byId<HTMLInputElement>("b-file");
    Object.defineProperty(input, "files", { value: [file], configurable: true });
    input.dispatchEvent(new Event("change"));
    await page.settle();
    const source = surface.appendedSources[0] as ChemDraftDocument;
    expect(source.pages.map(entry => entry.objects.map(object => object.type))).toEqual([["molecule", "electron-mark"]]);
    const objects = surface.document!.pages[0]!.objects;
    const added = objects.find(object => object.type === "molecule")!;
    const carried = objects.find(object => object.type === "electron-mark") as ElectronMarkObject;
    expect(carried.anchor).toMatchObject({ kind: "atom", objectId: added.id, atomId: "n" });
    expect(byId("b-import-report").textContent).not.toMatch(/not a molecule/);
    expect(byId("b-import-report").textContent).toContain("1 charge or radical mark came with its molecule.");
  });
});

describe("F: the enlarged cut view", () => {
  it("gives every bond of a 40-carbon chain its own tap target at 375 px, scrolling, with a close button", async () => {
    const width = window.innerWidth;
    Object.defineProperty(window, "innerWidth", { value: 375, configurable: true });
    try {
      const chain = "C".repeat(40);
      const { surface, page } = await mount({ nameLookup: { lookup: async () => "tetracontane" } });
      const [id] = place(surface, chain);
      await next(page);
      await page.settle();
      const tile = tileOf(page, id!);
      // On the tile, fitted to a phone's width, the chain's tap targets run into each other.
      const tileSvg = tile.querySelector<SVGSVGElement>("svg.b-structure")!;
      const fitted = Math.min(1, (375 - 40) / Number(tileSvg.getAttribute("width")));
      const tileSegments = [...tileSvg.querySelectorAll(".b-bond-hit")].map(line => segmentOf(line, fitted));
      expect(minimumGap(tileSegments)).toBeLessThan(BOND_HIT_PX);
      const open = tile.querySelector<HTMLButtonElement>(".b-zoom-open")!;
      open.focus();
      await click(page, open);
      const dialog = byId("b-zoom");
      expect(dialog.hidden).toBe(false);
      expect(dialog.getAttribute("role")).toBe("dialog");
      const svg = dialog.querySelector<SVGSVGElement>("svg.b-zoom-structure")!;
      const scale = Number(svg.getAttribute("width")) / Number(svg.getAttribute("viewBox")!.split(" ")[2]);
      const hits = [...svg.querySelectorAll(".b-bond-hit")];
      expect(hits).toHaveLength(39);
      const segments = hits.map(line => segmentOf(line, scale));
      // No two bonds' targets (BOND_HIT_PX across) overlap, so each bond can be tapped on its own.
      expect(minimumGap(segments)).toBeGreaterThanOrEqual(BOND_HIT_PX);
      for (const hit of hits) expect(Number(hit.getAttribute("stroke-width"))).toBeGreaterThanOrEqual(24);
      // Wider than a phone: the view scrolls (builder.css .b-zoom-view) and the drawing is not shrunk to fit.
      expect(Number(svg.getAttribute("width"))).toBeGreaterThan(375);
      // A tap in the enlarged view cuts that bond (or says why not) on the tile too.
      const problem = () => page.state.problems[Object.keys(page.state.problems)[0]!]!;
      const before = [...problem().cuts];
      const bondIndex = Number(hits[19]!.getAttribute("data-bond"));
      hits[19]!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      await page.settle();
      const changed = problem().cuts.includes(bondIndex) !== before.includes(bondIndex);
      expect(changed || byId("b-zoom-status").textContent !== "").toBe(true);
      expect(byId("b-zoom").querySelector(`[data-bond="${bondIndex}"]`)!.getAttribute("aria-pressed")).toBe(String(problem().cuts.includes(bondIndex)));
      await click(page, byId("b-zoom-close"));
      expect(dialog.hidden).toBe(true);
      expect(document.activeElement).toBe(tileOf(page, id!).querySelector(".b-zoom-open"));
    } finally {
      Object.defineProperty(window, "innerWidth", { value: width, configurable: true });
    }
  }, 30_000);
});

function segmentOf(line: Element, scale: number): HitSegment {
  const value = (name: string) => Number(line.getAttribute(name)) * scale;
  return { bond: Number(line.getAttribute("data-bond")), x1: value("x1"), y1: value("y1"), x2: value("x2"), y2: value("y2") };
}

/** The smallest gap between two tap targets' centre lines, screen pixels. */
function minimumGap(segments: readonly HitSegment[]): number {
  let gap = Infinity;
  for (let i = 0; i < segments.length; i++) for (let j = i + 1; j < segments.length; j++) gap = Math.min(gap, segmentDistance(segments[i]!, segments[j]!));
  return gap;
}

describe("H and I: wedges and ring cuts", () => {
  it("offers Play without stereo for a drawing refused only for a drawn wedge (wedged ethane)", async () => {
    const { surface, page } = await mount();
    const empty = createEmptyDocument();
    const ethane = nativeMolecule(empty, "ethane", [atom("a1", "C", 300, 300), atom("a2", "C", 319, 289)], [bond("b1", "a1", "a2", { display: { bondStyle: "wedge" } })]);
    const result = surface.appendDrawing([ethane], "test");
    expect(result.appended).toBe(true);
    await next(page);
    const tile = tiles()[0]!;
    expect(tile.textContent).toContain(STEREO_REFUSAL);
    const button = [...tile.querySelectorAll("button")].find(entry => entry.textContent === "Play without stereo");
    expect(button).toBeDefined();
    await click(page, button!);
    expect(Object.values(page.state.problems)[0]!.smiles).toBe("CC");
    expect(tiles()[0]!.querySelector(".b-tile-status")!.textContent).toContain("Stereo removed by you");
  });

  it("calls one card from a single ring cut a ring opened at one bond, not the whole molecule", async () => {
    const ring = canonical("C1CCCCC1");
    expect(piecesText(fragmentsForCuts(ring, []))).toBe("1 card: the whole molecule (no Start here).");
    expect(piecesText(fragmentsForCuts(ring, [0]))).toBe("1 card: the ring opened at one bond (no Start here).");
    const { surface, page } = await mount();
    const [id] = place(surface, "C1CCCCC1");
    await next(page);
    const problem = () => Object.values(page.state.problems)[0]!;
    const bondIndex = cuttableBonds(ring)[0]!;
    if (problem().cuts.includes(bondIndex)) {
      tileOf(page, id!).querySelector<SVGElement>(`[data-bond="${bondIndex}"]`)!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      await page.settle();
    }
    for (const cut of problem().cuts) {
      tileOf(page, id!).querySelector<SVGElement>(`[data-bond="${cut}"]`)!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      await page.settle();
    }
    expect(problem().cuts).toEqual([]);
    tileOf(page, id!).querySelector<SVGElement>(`[data-bond="${bondIndex}"]`)!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await page.settle();
    expect(problem().cuts).toEqual([bondIndex]);
    expect(tileOf(page, id!).querySelector(".b-pieces")!.textContent).toBe("1 card: the ring opened at one bond (no Start here).");
  });
});

describe("J: the upload's focus style", () => {
  it("puts the file input just before its label, so the label shows the input's keyboard focus", async () => {
    await mount();
    const input = byId<HTMLInputElement>("b-file");
    const label = document.querySelector<HTMLLabelElement>('.b-upload input[type="file"] + label')!;
    expect(label).not.toBeNull();
    expect(label.htmlFor).toBe("b-file");
    expect(input.nextElementSibling).toBe(label);
  });
});

describe("K: saved cuts whose check does not finish", () => {
  /** A saved Step 2 with ethyl acetate whose cuts the tutor moved (one default cut joined again). */
  async function savedMovedCuts(storage: MemoryStorage) {
    const first = await mount({ storage });
    const [ester] = place(first.surface, "CCOC(C)=O");
    await next(first.page);
    const id = Object.keys(first.page.state.problems)[0]!;
    const cut = first.page.state.problems[id]!.cuts[0]!;
    tileOf(first.page, ester!).querySelector<SVGElement>(`[data-bond="${cut}"]`)!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await first.page.settle();
    const cuts = [...first.page.state.problems[id]!.cuts];
    expect(cuts).not.toContain(cut);
    first.page.dispose();
    mounted = [];
    document.body.replaceChildren();
    return { id, ester: ester!, cuts };
  }
  const savedCuts = (storage: MemoryStorage, id: string) =>
    (JSON.parse(storage.data.get(DRAFT_KEY)!) as { problems: { id: string; cuts: number[] }[] }).problems.find(problem => problem.id === id)!.cuts;

  it.each([
    ["ran out of time", { status: "refused", reason: CHECK_TOO_LONG, timedOut: true }],
    ["could not run (the worker failed)", { status: "refused", reason: CHECKS_FAILED("the worker stopped"), failed: true }]
  ] as const)("keeps the tutor's cuts when their check %s, says Not checked yet with Retry, and keeps Done unavailable", async (_label, failure) => {
    const storage = new MemoryStorage();
    const { id, ester, cuts } = await savedMovedCuts(storage);
    const real = createBuilderChecks();
    let fail = true;
    const defaults = vi.fn(real.defaultCuts);
    const checks: BuilderChecks = {
      ...real,
      defaultCuts: defaults,
      checkCuts: async (tile, smiles, asked) => (fail ? { ...failure } : real.checkCuts(tile, smiles, asked))
    };
    const { page } = await mount({ storage, checks });
    expect(page.step).toBe(2);
    const problem = page.state.problems[id]!;
    // Not replaced by the defaults, and no "no longer fit" note: the check said nothing about the cuts.
    expect(problem.cuts).toEqual(cuts);
    expect(problem.unchecked).toBe(true);
    expect(problem.cutsNote).toBeUndefined();
    expect(defaults).not.toHaveBeenCalled();
    const tile = tileOf(page, ester);
    expect(tile.querySelector(".b-tile-status")!.textContent).toContain(NOT_CHECKED);
    expect(byId<HTMLButtonElement>("b-done").disabled).toBe(true);
    expect(byId("b-done-reason").textContent).toBe(DONE_NOT_CHECKED);
    // The draft keeps the tutor's cuts.
    expect(savedCuts(storage, id)).toEqual(cuts);
    // Retry, with the check working again: the same cuts pass, and Done is available.
    fail = false;
    await click(page, tile.querySelector<HTMLButtonElement>(".b-retry")!);
    expect(page.state.problems[id]!.cuts).toEqual(cuts);
    expect(page.state.problems[id]!.unchecked).toBeUndefined();
    expect(tile.querySelector(".b-retry")).toBeNull();
    expect(tile.querySelector(".b-tile-status")!.textContent).not.toContain(NOT_CHECKED);
    expect(byId<HTMLButtonElement>("b-done").disabled).toBe(false);
    real.dispose();
  });

  it("falls back to the default cuts, with its note, only when the check really refuses the saved cuts", async () => {
    const storage = new MemoryStorage();
    const { id, cuts } = await savedMovedCuts(storage);
    const real = createBuilderChecks();
    const checks: BuilderChecks = { ...real, checkCuts: async () => ({ status: "refused", reason: CANNOT_JOIN }) };
    const { page } = await mount({ storage, checks });
    const problem = page.state.problems[id]!;
    expect(problem.cuts).not.toEqual(cuts);
    expect(problem.cuts).toEqual(defaultCuts(ETHYL_ACETATE)!.fragments.cuts);
    expect(problem.cutsNote).toBe(SAVED_CUTS_NOTE);
    expect(problem.unchecked).toBeUndefined();
    expect(byId<HTMLButtonElement>("b-done").disabled).toBe(false);
    real.dispose();
  });
});

describe("L: the hidden editor and the enlarged view's size", () => {
  it("makes the whole hidden editor inert and aria-hidden through Step 1 while Step 2 shows, its own controls included, and back on Back", async () => {
    const { surface, page } = await mount();
    const host = byId("b-editor");
    const step1 = byId("b-step1");
    expect(host.closest("#b-step1")).toBe(step1);
    // Controls the editor draws inside its host (its document zoom group, as ChemDraft's editor does).
    const zoomGroup = document.createElement("div");
    zoomGroup.setAttribute("role", "group");
    zoomGroup.setAttribute("aria-label", "Document zoom");
    for (const label of ["Zoom Out", "Zoom In"]) {
      const button = document.createElement("button");
      button.setAttribute("aria-label", label);
      zoomGroup.append(button);
    }
    host.append(zoomGroup);
    place(surface, "CCO");
    await page.settle();
    expect(zoomGroup.querySelector("button")!.closest("[inert], [aria-hidden=\"true\"]")).toBeNull();
    await next(page);
    expect(step1.hasAttribute("inert")).toBe(true);
    expect(step1.getAttribute("aria-hidden")).toBe("true");
    for (const button of zoomGroup.querySelectorAll("button")) {
      expect(button.closest("[inert]")).toBe(step1);
      expect(button.closest('[aria-hidden="true"]')).toBe(step1);
    }
    await click(page, byId("b-back"));
    expect(step1.hasAttribute("inert")).toBe(false);
    expect(step1.getAttribute("aria-hidden")).toBe("false");
    expect(zoomGroup.querySelector("button")!.closest("[inert], [aria-hidden=\"true\"]")).toBeNull();
  });

  it("enlarges a small molecule in the cut view to fill the view's width, with bonds no longer than MAX_ZOOM_BOND_PX", async () => {
    const { surface, page } = await mount();
    const [id] = place(surface, "CCC(C)=O");
    await page.settle();
    await next(page);
    Object.defineProperty(byId("b-zoom-view"), "clientWidth", { value: 724, configurable: true });
    const tile = tileOf(page, id!);
    const tileWidth = Number(tile.querySelector("svg.b-structure")!.getAttribute("width"));
    await click(page, tile.querySelector<HTMLButtonElement>(".b-zoom-open")!);
    const svg = byId("b-zoom").querySelector<SVGSVGElement>("svg.b-zoom-structure")!;
    const scale = Number(svg.getAttribute("data-scale"));
    expect(Number(svg.getAttribute("width"))).toBeGreaterThan(tileWidth * 2);
    expect(Number(svg.getAttribute("width"))).toBeLessThanOrEqual(700 + 1);
    expect(scale).toBeLessThanOrEqual(MAX_ZOOM_BOND_PX / 46 + 1e-9);
    // The tap targets only part further.
    const hits = [...svg.querySelectorAll(".b-bond-hit")].map(line => segmentOf(line, scale));
    expect(minimumGap(hits)).toBeGreaterThanOrEqual(BOND_HIT_PX);
  });
});

describe("M: one name per thing", () => {
  it("exports no unused re-export, and tells the draft-restore error's name from the notice shown for it", async () => {
    const exported = Object.keys(await import("./page"));
    expect(exported).not.toContain("oneMoleculePerPage");
    expect(exported).not.toContain("DRAFT_RESTORE_REFUSED");
    expect(DRAFT_RESTORE_REFUSED).toBe("DraftRestoreRefused");
    expect(DRAFT_RESTORE_REFUSED_NOTICE).toMatch(/could not be reopened unchanged/);
  });
});

describe("N: text fields never make iOS zoom the page", () => {
  const here = dirname(fileURLToPath(import.meta.url));
  // iOS Safari zooms into a focused field whose text is under 16 px and stays zoomed after the keyboard closes.
  // jsdom's getComputedStyle ignores specificity, so the stylesheet is read here: every rule of builder.css
  // (in any media block, so phones and touch screens included) that sets the font size of one of the page's
  // fields must set at least 16 px, and at least one rule outside any media block must set it, so no field is
  // left with the body's 15 px on any device.
  const css = readFileSync(join(here, "builder.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  interface Rule { selectors: string[]; declarations: string; media: string }
  /** Selector lists split at their top-level commas (not those inside :is(...)). */
  const splitSelectors = (prelude: string) => {
    const parts: string[] = [];
    let depth = 0, start = 0;
    for (let index = 0; index < prelude.length; index++) {
      const char = prelude[index];
      if (char === "(") depth++;
      else if (char === ")") depth--;
      else if (char === "," && depth === 0) { parts.push(prelude.slice(start, index).trim()); start = index + 1; }
    }
    parts.push(prelude.slice(start).trim());
    return parts.filter(Boolean);
  };
  const rulesOf = (text: string, media: string): Rule[] => {
    const rules: Rule[] = [];
    let at = 0;
    while (at < text.length) {
      const open = text.indexOf("{", at);
      if (open < 0) break;
      const prelude = text.slice(at, open).trim();
      if (prelude.startsWith("@")) {
        let depth = 1, end = open + 1;
        for (; depth > 0; end++) depth += text[end] === "{" ? 1 : text[end] === "}" ? -1 : 0;
        rules.push(...rulesOf(text.slice(open + 1, end - 1), prelude));
        at = end;
      } else {
        const close = text.indexOf("}", open);
        rules.push({ selectors: splitSelectors(prelude), declarations: text.slice(open + 1, close), media });
        at = close + 1;
      }
    }
    return rules;
  };
  /** The font size a rule's declarations leave in px (the last of font-size and the font shorthand), "inherit", or undefined. */
  const fontSizeOf = (declarations: string): number | "inherit" | "unknown" | undefined => {
    let size: number | "inherit" | "unknown" | undefined;
    for (const declaration of declarations.split(";")) {
      const colon = declaration.indexOf(":");
      if (colon < 0) continue;
      const property = declaration.slice(0, colon).trim();
      const value = declaration.slice(colon + 1).trim();
      if (property !== "font" && property !== "font-size") continue;
      if (/^(inherit|initial|unset|revert)$/.test(value)) { size = "inherit"; continue; }
      const length = /(?:^|\s)(\d*\.?\d+)(px|rem)\b/.exec(value);
      size = length ? Number(length[1]) * (length[2] === "rem" ? 16 : 1) : "unknown";
    }
    return size;
  };
  const rules = rulesOf(css, "");

  it("sets 16 px or more for the paste box, names, hints, time limits, level titles and the level select", async () => {
    const { surface, page, root } = await mount();
    root.id = "builder-root";
    place(surface, ETHYL_ACETATE);
    await page.settle();
    await next(page);
    await click(page, byId("b-add-level"));
    const fields = [...root.querySelectorAll<HTMLElement>("input, textarea, select")]
      .filter(field => (field as HTMLInputElement).type !== "file" && !field.closest(".b-editor"));
    const described = fields.map(field => field.id || field.className || field.closest("label")?.className || field.tagName);
    expect(described).toEqual(expect.arrayContaining(["b-paste-box", "b-name", "b-hint", "b-time", "b-level-select", "b-level-title"]));
    expect(fields.filter(field => field.matches(".b-level-title input"))).toHaveLength(2);
    for (const [index, field] of fields.entries()) {
      const sizes = rules.flatMap(rule => {
        const size = fontSizeOf(rule.declarations);
        return size !== undefined && rule.selectors.some(selector => field.matches(selector))
          ? [{ selector: rule.selectors.join(", "), media: rule.media, size }] : [];
      });
      expect(sizes.length, `${described[index]} has a font size of its own`).toBeGreaterThan(0);
      expect(sizes.some(entry => entry.media === ""), `${described[index]} is sized on every device`).toBe(true);
      for (const entry of sizes) {
        expect(typeof entry.size === "number" && entry.size >= 16, `${described[index]}: ${entry.selector} ${entry.media} gives ${entry.size}`).toBe(true);
      }
    }
  });

  it("leaves page zoom enabled", () => {
    const html = readFileSync(join(here, "..", "..", "..", "..", "builder", "index.html"), "utf8");
    const viewport = /<meta name="viewport" content="([^"]*)"/.exec(html)?.[1];
    expect(viewport).toBeDefined();
    expect(viewport).not.toMatch(/user-scalable\s*=\s*(no|0)|maximum-scale/);
  });
});

describe("O: a name typed after a pasted SMILES", () => {
  const PASTE = "CCOC(C)=O ethyl acetate\nCC(C)=O\nCC(=O)C(C)C 3-methyl-2-butanone (MIPK)\nCCOC(C)=O Ester two";
  const TYPED = ["ethyl acetate", "acetone", "3-methyl-2-butanone (MIPK)", "Ester two"];
  const names = () => tiles().map(tile => tile.querySelector<HTMLInputElement>(".b-name")!.value);
  /** The name lookup, recording what it was asked. */
  const recordingLookup = () => {
    const asked: string[] = [];
    const lookup: NameLookup = { lookup: async smiles => { asked.push(smiles); return NAMES[smiles]; } };
    return { asked, lookup };
  };
  const addPaste = async (page: BuilderPage, text: string) => {
    byId<HTMLTextAreaElement>("b-paste-box").value = text;
    await click(page, byId("b-paste-add"));
  };

  it("becomes the problem's name as typed; the lookup names only the lines without one; each copy keeps its own", async () => {
    const { asked, lookup } = recordingLookup();
    const { page } = await mount({ nameLookup: lookup });
    await addPaste(page, PASTE);
    await next(page);
    expect(names()).toEqual(TYPED);
    expect(asked).toEqual([ACETONE]);
    expect(Object.values(page.state.problems).map(problem => problem.nameEdited)).toEqual([true, false, true, true]);
  });

  it("takes the name from a clipboard paste too", async () => {
    const { page } = await mount();
    pasteEvent(byId("b-paste-box"), { text: "CC(C)=O Dimethyl ketone" });
    await page.settle();
    await next(page);
    expect(names()).toEqual(["Dimethyl ketone"]);
  });

  it("stays editable, and survives going Back and on again", async () => {
    const { page } = await mount();
    await addPaste(page, PASTE);
    await next(page);
    type(tiles()[2]!.querySelector<HTMLInputElement>(".b-name")!, "MIPK");
    await click(page, byId("b-back"));
    await next(page);
    expect(names()).toEqual(["ethyl acetate", "acetone", "MIPK", "Ester two"]);
  });

  it("survives a draft restore before Next (Step 1) and after it (Step 2)", async () => {
    const storage = new MemoryStorage();
    const first = await mount({ storage });
    await addPaste(first.page, PASTE);
    await first.page.settle();
    first.page.dispose();
    mounted = [];
    document.body.replaceChildren();

    const { asked, lookup } = recordingLookup();
    const second = await mount({ storage, nameLookup: lookup });
    expect(second.page.step).toBe(1);
    await next(second.page);
    expect(names()).toEqual(TYPED);
    expect(asked).toEqual([ACETONE]);
    // A paste after the restore names its own molecule, never one restored.
    await click(second.page, byId("b-back"));
    await addPaste(second.page, "O=C1CCCCC1 Cyclohexanone (ring)");
    await next(second.page);
    expect(names()).toEqual([...TYPED, "Cyclohexanone (ring)"]);
    type(tiles()[0]!.querySelector<HTMLInputElement>(".b-name")!, "EtOAc");
    await second.page.settle();
    second.page.dispose();
    mounted = [];
    document.body.replaceChildren();

    const third = await mount({ storage });
    expect(third.page.step).toBe(2);
    expect(names()).toEqual(["EtOAc", ...TYPED.slice(1), "Cyclohexanone (ring)"]);
  });

  it("stays with the molecule it was pasted as: the same SMILES pasted again with no name gets the lookup", async () => {
    const { asked, lookup } = recordingLookup();
    const { page, surface } = await mount({ nameLookup: lookup });
    await addPaste(page, "CC(C)=O Dimethyl ketone");
    await next(page);
    expect(names()).toEqual(["Dimethyl ketone"]);
    expect(asked).toEqual([]);
    await click(page, byId("b-back"));
    await click(page, byId("b-undo"));
    expect(surface.document!.pages[0]!.objects).toHaveLength(0);
    await addPaste(page, "CC(C)=O");
    await next(page);
    expect(names(), "the lookup's name, not the one typed for the undone paste").toEqual(["acetone"]);
    expect(asked).toEqual([ACETONE]);
    expect(Object.values(page.state.problems)[0]).toMatchObject({ name: "acetone", nameEdited: false });
  });

  it("is cut to the Name field's length, as the field cuts a longer paste", async () => {
    const { page } = await mount();
    const field = () => tiles()[0]!.querySelector<HTMLInputElement>(".b-name")!;
    await addPaste(page, `CC(C)=O ${"k".repeat(MAX_PROBLEM_NAME_LENGTH + 40)}`);
    await next(page);
    expect(field().maxLength).toBe(MAX_PROBLEM_NAME_LENGTH);
    expect(names()).toEqual(["k".repeat(MAX_PROBLEM_NAME_LENGTH)]);
  });

  it("saves in the draft only while its molecule is on the canvas", async () => {
    const storage = new MemoryStorage();
    const { page } = await mount({ storage });
    // A molecule with no typed name stays, so the canvas is never empty (an empty page is saved as no draft).
    await addPaste(page, "CCO");
    await addPaste(page, "CC(C)=O Dimethyl ketone\nCCOC(C)=O ethyl acetate");
    await page.settle();
    const saved = () => JSON.parse(storage.getItem(DRAFT_KEY)!).typedNames as { objectId: string; name: string }[] | undefined;
    expect(saved()?.map(entry => entry.name)).toEqual(["Dimethyl ketone", "ethyl acetate"]);
    await click(page, byId("b-undo"));
    await page.settle();
    expect(saved()).toBeUndefined();
  });

  it("is saved on its problem marked as typed, and dropped from the saved problem once its molecule leaves the canvas", async () => {
    const storage = new MemoryStorage();
    const { page, surface } = await mount({ storage });
    await addPaste(page, "CC(C)=O Dimethyl ketone");
    await next(page);
    const id = Object.keys(page.state.problems)[0]!;
    const hint = tiles()[0]!.querySelector<HTMLInputElement>(".b-hint")!;
    hint.value = "a ketone";
    hint.dispatchEvent(new Event("input", { bubbles: true }));
    await page.settle();
    const savedProblem = () => (JSON.parse(storage.getItem(DRAFT_KEY)!).problems as Record<string, unknown>[]).find(problem => problem.id === id);
    expect(savedProblem()).toMatchObject({ name: "Dimethyl ketone", nameEdited: true, nameTyped: true, hint: "a ketone" });
    await click(page, byId("b-back"));
    await click(page, byId("b-undo"));
    expect(surface.document!.pages[0]!.objects).toHaveLength(0);
    await page.settle();
    const cleared = savedProblem()!;
    expect(cleared).toMatchObject({ name: "", nameEdited: false, hint: "a ketone" });
    expect(cleared.nameTyped).toBeUndefined();
  });
});

describe("O: a canvas code file that will not load (a tab open across a deploy)", () => {
  // The page logs each canvas failure (console.error): kept out of the test output.
  beforeEach(() => { vi.spyOn(console, "error").mockImplementation(() => undefined); });
  afterEach(() => vi.restoreAllMocks());
  const chunkError = () => new TypeError("Importing a module script failed.");
  const cssError = () => new Error("Unable to preload CSS for /assets/surface-abc.css");
  const noWait = { delay: async (_ms: number) => undefined, loadStylesheet: async (_href: string) => undefined };
  const preloadError = (payload: Error) => {
    const event = Object.assign(new Event("vite:preloadError", { cancelable: true }), { payload });
    window.dispatchEvent(event);
    return event;
  };
  const reloadButton = () => byId("b-editor").querySelector<HTMLButtonElement>(".b-reload");
  const fakeCanvas = () => vi.fn(async (_host: HTMLElement, initial: ChemDraftDocument | undefined) => new FakeBuilderSurface(initial));
  /** A saved Step 2 draft with one problem and a hint. */
  async function step2Draft(): Promise<MemoryStorage> {
    const storage = new MemoryStorage();
    const { page, surface } = await mount({ storage });
    place(surface, ACETONE);
    await next(page);
    type(tiles()[0]!.querySelector<HTMLInputElement>(".b-hint")!, "a ketone");
    await page.settle();
    page.dispose();
    document.body.replaceChildren();
    return storage;
  }
  /** A page whose canvas is not awaited, for what happens while it loads. */
  function start(deps: Partial<BuilderDeps> & { storage: MemoryStorage }): BuilderPage {
    const root = document.createElement("main");
    document.body.append(root);
    const page = mountBuilder(root, {
      createSurface: fakeCanvas(), nameLookup: { lookup: async () => undefined }, smilesPasteDeps: async () => oclDeps,
      download: () => undefined, confirm: () => true, saveDelayMs: 0, ...deps
    });
    mounted.push({ page, surface: undefined as unknown as FakeBuilderSurface, root, downloads: [], storage: deps.storage });
    return page;
  }

  it("retries the canvas, which comes up on the second try with no reload", async () => {
    const loadSurface = vi.fn().mockRejectedValueOnce(chunkError()).mockResolvedValue(undefined);
    const delay = vi.fn(noWait.delay);
    const reload = vi.fn();
    const createSurface = fakeCanvas();
    await mount({ loadSurface, createSurface, reload, loadRetry: { ...noWait, delay } });
    expect(loadSurface).toHaveBeenCalledTimes(2);
    expect(createSurface).toHaveBeenCalledTimes(1);
    expect(delay.mock.calls).toEqual([[1000]]);
    expect(reload).not.toHaveBeenCalled();
    expect(reloadButton()).toBeNull();
    expect(byId("b-editor").textContent).not.toContain(EDITOR_FAILED);
  });

  it("shows the failure after two retries, with a Reload button that only reloads, and the Step 2 draft keeps", async () => {
    const storage = await step2Draft();
    const loadSurface = vi.fn(async () => { throw chunkError(); });
    const createSurface = fakeCanvas();
    const reload = vi.fn();
    await mount({ storage, loadSurface, createSurface, reload, saveDelayMs: 60_000, loadRetry: noWait });
    expect(loadSurface).toHaveBeenCalledTimes(3);
    expect(createSurface).not.toHaveBeenCalled();
    expect(byId("b-editor").textContent).toContain(EDITOR_FAILED);
    expect(byId("b-next-reason").textContent).toBe(EDITOR_FAILED);
    expect(reload).not.toHaveBeenCalled();
    const writes = vi.spyOn(storage, "setItem");
    reloadButton()!.click();
    expect(reload).toHaveBeenCalledTimes(1);
    expect(writes).not.toHaveBeenCalled();
    // The browser's own pagehide, as the page goes.
    window.dispatchEvent(new Event("pagehide"));
    const saved = JSON.parse(storage.getItem(DRAFT_KEY)!);
    expect(saved.step).toBe(2);
    expect(saved.problems).toMatchObject([{ hint: "a ketone" }]);
  });

  it("writes no draft once the canvas has failed, so another tab's newer draft stays", async () => {
    const storage = await step2Draft();
    await mount({ storage, loadSurface: async () => { throw chunkError(); }, loadRetry: noWait });
    expect(reloadButton()).not.toBeNull();
    // Another tab saves after this one failed.
    const newer = storage.getItem(DRAFT_KEY)!.replace("a ketone", "newer hint");
    storage.setItem(DRAFT_KEY, newer);
    const writes = vi.spyOn(storage, "setItem");
    window.dispatchEvent(new Event("pagehide"));
    Object.defineProperty(document, "visibilityState", { value: "hidden", configurable: true });
    try {
      document.dispatchEvent(new Event("visibilitychange"));
    } finally {
      delete (document as { visibilityState?: string }).visibilityState;
    }
    expect(writes).not.toHaveBeenCalled();
    expect(storage.getItem(DRAFT_KEY)).toBe(newer);
  });

  it("does not retry any other failure, of the code or of the canvas itself", async () => {
    const fault = new ReferenceError("dynamically imported module is not defined");
    const loadSurface = vi.fn(async () => { throw fault; });
    await mount({ loadSurface, loadRetry: noWait });
    expect(loadSurface).toHaveBeenCalledTimes(1);
    expect(reloadButton()).not.toBeNull();
    mounted.pop()!.page.dispose();
    document.body.replaceChildren();

    const createSurface = vi.fn(async () => { throw chunkError(); });
    const loaded = vi.fn(async () => undefined);
    await mount({ loadSurface: loaded, createSurface, loadRetry: noWait });
    expect(loaded).toHaveBeenCalledTimes(1);
    expect(createSurface).toHaveBeenCalledTimes(1);
    expect(reloadButton()).not.toBeNull();
  });

  it("opens no canvas until a stylesheet reported late, after the first failure, has loaded", async () => {
    const order: string[] = [];
    const loadSurface = vi.fn().mockRejectedValueOnce(chunkError()).mockImplementation(async () => { order.push("code"); });
    const createSurface = vi.fn(async () => { order.push("canvas"); return new FakeBuilderSurface(); });
    await mount({
      loadSurface, createSurface,
      loadRetry: {
        delay: async () => { expect(preloadError(cssError()).defaultPrevented).toBe(true); },
        loadStylesheet: async href => { order.push(href); }
      }
    });
    expect(order).toEqual(["/assets/surface-abc.css", "code", "canvas"]);
  });

  it("opens no canvas at all when a stylesheet never loads", async () => {
    const loadSurface = vi.fn(async () => { preloadError(cssError()); });
    const createSurface = fakeCanvas();
    await mount({ loadSurface, createSurface, loadRetry: { ...noWait, loadStylesheet: async () => { throw cssError(); } } });
    expect(createSurface).not.toHaveBeenCalled();
    expect(byId("b-editor").textContent).toContain(EDITOR_FAILED);
  });

  it("drops the retry at Start over, and never reopens the discarded drawing", async () => {
    const storage = await step2Draft();
    const waiting = gate();
    const backingOff = gate();
    const loadSurface = vi.fn().mockRejectedValueOnce(chunkError()).mockResolvedValue(undefined);
    const createSurface = fakeCanvas();
    const page = start({
      storage, loadSurface, createSurface,
      loadRetry: { ...noWait, delay: () => { backingOff.open(); return waiting.promise; } }
    });
    await backingOff.promise;
    byId("b-start-over").click();
    waiting.open();
    await page.ready;
    await page.settle();
    expect(loadSurface).toHaveBeenCalledTimes(1);
    expect(createSurface).not.toHaveBeenCalled();
    expect(reloadButton()).not.toBeNull();
    expect(page.state.problems).toEqual({});
    window.dispatchEvent(new Event("pagehide"));
    // The draft stays deleted: a failed canvas writes nothing.
    expect(storage.getItem(DRAFT_KEY)).toBeNull();
  });

  it("opens an empty canvas when Start over comes while the code is still loading", async () => {
    const storage = await step2Draft();
    const code = gate();
    const createSurface = fakeCanvas();
    const page = start({ storage, loadSurface: () => code.promise, createSurface });
    byId("b-start-over").click();
    code.open();
    await page.ready;
    await page.settle();
    expect(createSurface.mock.calls.map(call => call[1])).toEqual([undefined]);
    expect(page.step).toBe(1);
    expect(byId("b-notice").textContent).toBe("");
  });

  it("drops the retry when the page is disposed", async () => {
    const waiting = gate();
    const backingOff = gate();
    const loadSurface = vi.fn().mockRejectedValueOnce(chunkError()).mockResolvedValue(undefined);
    const createSurface = fakeCanvas();
    const page = start({
      storage: new MemoryStorage(), loadSurface, createSurface,
      loadRetry: { ...noWait, delay: () => { backingOff.open(); return waiting.promise; } }
    });
    await backingOff.promise;
    page.dispose();
    waiting.open();
    await page.ready;
    expect(loadSurface).toHaveBeenCalledTimes(1);
    expect(createSurface).not.toHaveBeenCalled();
  });

  it("leaves a lazy load that fails under a working canvas to the browser", async () => {
    const reload = vi.fn();
    const { surface } = await mount({ reload });
    expect(preloadError(chunkError()).defaultPrevented).toBe(false);
    expect(preloadError(cssError()).defaultPrevented).toBe(false);
    expect(reload).not.toHaveBeenCalled();
    expect(surface.disposed).toBe(false);
    expect(reloadButton()).toBeNull();
  });
});

// ---------------------------------------------------------------------------------------------------------------

describe("P: a Start here atom read as another SMILES of the same molecule", () => {
  // o-xylene, as its ring's double bonds are drawn: one fingerprint, two strings. Atom 3 is a methyl carbon in the
  // first and a ring CH in the second.
  const FIRST = "Cc1c(C)cccc1";
  const SECOND = "Cc1ccccc1C";
  const status = (page: BuilderPage, id: string) => tileOf(page, id).querySelector(".b-tile-status")!.textContent!;
  const problem = (page: BuilderPage) => Object.values(page.state.problems)[0]!;
  const tapAtom = async (page: BuilderPage, id: string, atom: number) => {
    tileOf(page, id).querySelector<SVGElement>(`[data-atom="${atom}"]`)!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await page.settle();
  };
  /** FIRST pasted, Next, and its methyl carbon 3 tapped as Start here. */
  async function chosen(storage = new MemoryStorage()) {
    const mounted = await mount({ storage });
    const [id] = place(mounted.surface, FIRST);
    await next(mounted.page);
    expect(OCL.Molecule.fromSmiles(problem(mounted.page).smiles!).getConnAtoms(3)).toBe(1);
    await tapAtom(mounted.page, id!, 3);
    expect(problem(mounted.page).startAtom).toBe(3);
    return { ...mounted, id: id! };
  }

  it("drops the choice when the drawing is replaced by the other string, says so, and the note goes at the next atom tap", async () => {
    const { page, surface, id } = await chosen();
    await click(page, byId("b-back"));
    surface.erase(id);
    const [replaced] = place(surface, SECOND);
    await next(page);
    expect(problem(page)).toMatchObject({ objectId: replaced, smiles: SECOND });
    expect(problem(page).startAtom).toBeUndefined();
    expect(status(page, replaced!)).toContain(START_DROPPED_NOTE);
    expect(tileOf(page, replaced!).querySelector(`[data-atom="3"]`)!.getAttribute("aria-pressed")).not.toBe("true");
    expect(builderSetOf(page.state).set.levels[0]!.problems[0]!.startAtom).toBeUndefined();
    // The checks overwrite the cuts' note, never this one; an atom tap ends it.
    expect(problem(page).checking).toBe(false);
    await tapAtom(page, replaced!, 0);
    expect(problem(page).startAtom).toBe(0);
    expect(status(page, replaced!)).not.toContain(START_DROPPED_NOTE);
  });

  it("keeps the choice, with no note, through Back and Next, a reload, and a deleted and re-pasted copy of the same string", async () => {
    const storage = new MemoryStorage();
    const { page, surface, id } = await chosen(storage);
    await click(page, byId("b-back"));
    await next(page);
    expect(problem(page).startAtom).toBe(3);
    expect(status(page, id)).not.toContain(START_DROPPED_NOTE);
    await click(page, byId("b-back"));
    surface.erase(id);
    const [repasted] = place(surface, FIRST);
    await next(page);
    expect(problem(page)).toMatchObject({ objectId: repasted, startAtom: 3 });
    expect(status(page, repasted!)).not.toContain(START_DROPPED_NOTE);
    await page.settle();
    page.dispose();
    mounted = [];
    document.body.replaceChildren();
    const again = await mount({ storage });
    expect(again.page.step).toBe(2);
    expect(problem(again.page).startAtom).toBe(3);
    expect(status(again.page, repasted!)).not.toContain(START_DROPPED_NOTE);
    expect(JSON.parse(storage.getItem(DRAFT_KEY)!).problems[0]).not.toHaveProperty("startNote");
  });

  it("drops the choice of a restored draft whose canvas now reads as the other string, and saves no note", async () => {
    const storage = new MemoryStorage();
    const { page, id } = await chosen(storage);
    await page.settle();
    page.dispose();
    mounted = [];
    document.body.replaceChildren();
    const saved = JSON.parse(storage.getItem(DRAFT_KEY)!);
    expect(saved.problems[0]).toMatchObject({ startAtom: 3, cutsSmiles: FIRST });
    // The same object, now drawn with the ring's other double bonds.
    const drawing = deserializeDocument(saved.document);
    const objects = drawing.pages[0]!.objects.map(object => (object.id === id ? pasted(SECOND, id) : object));
    saved.document = serializeDocument({ ...drawing, pages: [{ ...drawing.pages[0]!, objects }, ...drawing.pages.slice(1)] });
    storage.setItem(DRAFT_KEY, JSON.stringify(saved));
    const again = await mount({ storage });
    expect(again.page.step).toBe(2);
    expect(problem(again.page)).toMatchObject({ objectId: id, smiles: SECOND });
    expect(problem(again.page).startAtom).toBeUndefined();
    expect(status(again.page, id)).toContain(START_DROPPED_NOTE);
    // No other tab has saved since, so the draft is written as it reads now.
    const rewritten = JSON.parse(storage.getItem(DRAFT_KEY)!).problems[0];
    expect(rewritten.startAtom).toBeUndefined();
    expect(rewritten.cutsSmiles).toBe(SECOND);
    expect(storage.getItem(DRAFT_KEY)).not.toContain(START_DROPPED_NOTE);
  });
});

describe("Q: the enlarged cut view keeps its place on a tap", () => {
  /**
   * Layout for the cut view, as a browser has it: an emptied view that is measured loses its scroll position, a
   * focus() without preventScroll scrolls (here, back to the top left), and the drawing's box moves with the scroll
   * (it starts at the content's origin). A bond's box is inside the view unless `bondsOutside` is set.
   */
  function layout(view: HTMLElement, size: { width: number; height: number }) {
    let left = 0;
    let top = 0;
    const clamp = () => {
      if (view.childElementCount === 0) left = top = 0;
    };
    Object.defineProperty(view, "clientWidth", { configurable: true, get: () => { clamp(); return size.width; } });
    Object.defineProperty(view, "clientHeight", { configurable: true, get: () => { clamp(); return size.height; } });
    Object.defineProperty(view, "scrollLeft", { configurable: true, get: () => { clamp(); return left; }, set: (value: number) => { left = value; } });
    Object.defineProperty(view, "scrollTop", { configurable: true, get: () => { clamp(); return top; }, set: (value: number) => { top = value; } });
    const focus = SVGElement.prototype.focus;
    const calls: (FocusOptions | undefined)[] = [];
    const spy = vi.spyOn(SVGElement.prototype, "focus").mockImplementation(function (this: SVGElement, options?: FocusOptions) {
      calls.push(options);
      if (!options?.preventScroll && view.contains(this)) left = top = 0;
      focus.call(this, options);
    });
    const frame = vi.spyOn(view, "getBoundingClientRect").mockImplementation(() => DOMRect.fromRect({ x: 0, y: 0, width: size.width, height: size.height }));
    const stub = {
      calls, bondsOutside: false, bondX: undefined as number | undefined,
      restore: () => { spy.mockRestore(); boxes.mockRestore(); frame.mockRestore(); },
      get left() { return left; }, get top() { return top; }
    };
    const boxes = vi.spyOn(SVGElement.prototype, "getBoundingClientRect").mockImplementation(function (this: SVGElement) {
      clamp();
      if (this.classList.contains("b-zoom-structure")) {
        return DOMRect.fromRect({ x: -left, y: -top, width: Number(this.getAttribute("width")), height: Number(this.getAttribute("height")) });
      }
      const bond = this.hasAttribute("data-bond");
      return DOMRect.fromRect({ x: bond && stub.bondX !== undefined ? stub.bondX : stub.bondsOutside && bond ? size.width + 100 : 40, y: 40, width: 30, height: 30 });
    });
    return stub;
  }
  const view = () => byId("b-zoom-view");
  const scaleShown = () => Number(view().querySelector(".b-zoom-structure")!.getAttribute("data-scale"));
  async function zoomed(smiles: string) {
    const { surface, page } = await mount({ nameLookup: { lookup: async () => "chain" } });
    const [id] = place(surface, smiles);
    await next(page);
    const size = { width: 375, height: 300 };
    const stub = layout(view(), size);
    await click(page, tileOf(page, id!).querySelector<HTMLButtonElement>(".b-zoom-open")!);
    return { page, id: id!, size, stub };
  }
  const problem = (page: BuilderPage) => Object.values(page.state.problems)[0]!;

  it("keeps the scroll offsets on a bond tap and on an atom tap, reading them before the view is emptied, and focuses without scrolling", async () => {
    const { page, stub } = await zoomed("CCCCCCCCCCCCCCCCCCCC");
    try {
      view().scrollLeft = 140;
      view().scrollTop = 60;
      const scale = scaleShown();
      const bond = problem(page).cuts[0]!;
      view().querySelector<SVGElement>(`[data-bond="${bond}"]`)!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      await page.settle();
      expect(problem(page).cuts).not.toContain(bond);
      expect(scaleShown()).toBe(scale);
      expect([stub.left, stub.top]).toEqual([140, 60]);
      expect(document.activeElement).toBe(view().querySelector(`[data-bond="${bond}"]`));
      expect(stub.calls.at(-1)).toEqual({ preventScroll: true });

      const atom = view().querySelector<SVGElement>("[data-atom]")!;
      const index = Number(atom.getAttribute("data-atom"));
      atom.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      await page.settle();
      expect(problem(page).startAtom).toBe(index);
      expect([stub.left, stub.top]).toEqual([140, 60]);
      expect(document.activeElement).toBe(view().querySelector(`[data-atom="${index}"]`));
      expect(stub.calls.at(-1)).toEqual({ preventScroll: true });
    } finally {
      stub.restore();
    }
  }, 30_000);

  it("sizes an uncut molecule for bond targets only, and a cut one for its atom targets too", async () => {
    const height = window.innerHeight;
    Object.defineProperty(window, "innerHeight", { value: 700, configurable: true });
    const { page, size, stub } = await zoomed("CCCCCCCC");
    try {
      const depiction = depictTargetSmiles("CCCCCCCC");
      if (depiction.status !== "drawn") throw new Error("octane not drawn");
      const fit = { width: size.width - 24, height: 700 - 200 };
      const tap = async (bond: number) => {
        view().querySelector<SVGElement>(`[data-bond="${bond}"]`)!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
        await page.settle();
      };
      for (const bond of [...problem(page).cuts]) await tap(bond);
      expect(problem(page).cuts).toEqual([]);
      expect(view().querySelector("[data-atom]")).toBeNull();
      const uncut = zoomScale(depiction, fit, false);
      const cut = zoomScale(depiction, fit, true);
      expect(uncut).not.toBeCloseTo(cut, 3);
      expect(scaleShown()).toBe(Number(uncut.toFixed(3)));
      await tap(Number(view().querySelector("[data-bond]")!.getAttribute("data-bond")));
      expect(problem(page).cuts.length).toBe(1);
      expect(scaleShown()).toBe(Number(cut.toFixed(3)));
    } finally {
      stub.restore();
      Object.defineProperty(window, "innerHeight", { value: height, configurable: true });
    }
  }, 30_000);

  it("keeps the point at the view's centre at the centre when the drawing's scale changes", async () => {
    const { page, size, stub } = await zoomed("CCN(CC)CC");
    try {
      view().scrollLeft = 30;
      view().scrollTop = 20;
      const before = scaleShown();
      // The view's width changes (a scrollbar comes or goes), so the redrawn molecule fills it at another scale.
      size.width = 600;
      const bond = problem(page).cuts[0]!;
      view().querySelector<SVGElement>(`[data-bond="${bond}"]`)!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      await page.settle();
      const after = scaleShown();
      expect(after).not.toBeCloseTo(before, 2);
      // The drawing starts at the content's origin.
      expect(stub.left).toBeCloseTo(Math.max(0, (30 + 600 / 2) * (after / before) - 600 / 2), 0);
      expect(stub.top).toBeCloseTo(Math.max(0, (20 + 300 / 2) * (after / before) - 300 / 2), 0);
      expect(stub.left).toBeGreaterThan(0);
    } finally {
      stub.restore();
    }
  }, 30_000);

  it("opens at the top left again", async () => {
    const { page, stub } = await zoomed("CCCCCCCCCCCCCCCCCCCC");
    try {
      view().scrollLeft = 140;
      const bond = problem(page).cuts[0]!;
      view().querySelector<SVGElement>(`[data-bond="${bond}"]`)!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      await page.settle();
      expect(stub.left).toBe(140);
      await click(page, byId("b-zoom-close"));
      await click(page, tiles()[0]!.querySelector<HTMLButtonElement>(".b-zoom-open")!);
      expect([stub.left, stub.top]).toEqual([0, 0]);
    } finally {
      stub.restore();
    }
  }, 30_000);

  it("keeps a keyboard user's focus on the same bond, and brings it into view only when it is out of sight", async () => {
    const { page, stub } = await zoomed("CCCCCCCCCCCCCCCCCCCC");
    const into = vi.fn();
    const had = Object.getOwnPropertyDescriptor(Element.prototype, "scrollIntoView");
    Object.defineProperty(Element.prototype, "scrollIntoView", { configurable: true, writable: true, value: into });
    try {
      const press = async (bond: number) => {
        const target = view().querySelector<SVGElement>(`[data-bond="${bond}"]`)!;
        target.focus();
        view().scrollLeft = 140;
        target.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
        await page.settle();
        expect(document.activeElement).toBe(view().querySelector(`[data-bond="${bond}"]`));
        expect(document.activeElement).not.toBe(target);
      };
      const bond = problem(page).cuts[0]!;
      await press(bond);
      expect(stub.left).toBe(140);
      expect(into).not.toHaveBeenCalled();
      stub.bondsOutside = true;
      await press(bond);
      expect(into).toHaveBeenCalledTimes(1);
      expect(into.mock.contexts[0]).toBe(view().querySelector(`[data-bond="${bond}"]`));
    } finally {
      if (had) Object.defineProperty(Element.prototype, "scrollIntoView", had);
      else delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView;
      stub.restore();
    }
  }, 30_000);

  it("leaves the view where it is after a tap on a bond partly in sight, and scrolls only to one wholly out of sight", async () => {
    const { page, stub } = await zoomed("CCCCCCCCCCCCCCCCCCCC");
    const into = vi.fn();
    const had = Object.getOwnPropertyDescriptor(Element.prototype, "scrollIntoView");
    Object.defineProperty(Element.prototype, "scrollIntoView", { configurable: true, writable: true, value: into });
    const tap = async (bond: number) => {
      view().querySelector<SVGElement>(`[data-bond="${bond}"]`)!.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 }));
      await page.settle();
    };
    try {
      view().scrollLeft = 140;
      // Clipped by the view's left edge: 11 px of its 30 px box still in sight.
      stub.bondX = -19;
      const bond = problem(page).cuts[0]!;
      await tap(bond);
      expect(problem(page).cuts).not.toContain(bond);
      expect(into).not.toHaveBeenCalled();
      expect(stub.left).toBe(140);
      // Wholly out of sight, just past the left edge.
      stub.bondX = -30;
      await tap(problem(page).cuts[0]!);
      expect(into).toHaveBeenCalledTimes(1);
    } finally {
      if (had) Object.defineProperty(Element.prototype, "scrollIntoView", had);
      else delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView;
      stub.restore();
    }
  }, 30_000);
});

describe("R: a tab with no canvas, or nothing to save, writes no draft", () => {
  const chunkError = () => new TypeError("Importing a module script failed.");
  const noWait = { delay: async (_ms: number) => undefined, loadStylesheet: async (_href: string) => undefined };
  /** A saved Step 2 draft with one problem and a hint, and the newer draft another tab saves over it. */
  async function drafts() {
    const storage = new MemoryStorage();
    const { page, surface } = await mount({ storage });
    place(surface, ACETONE);
    await next(page);
    type(tiles()[0]!.querySelector<HTMLInputElement>(".b-hint")!, "a ketone");
    await page.settle();
    page.dispose();
    mounted = [];
    document.body.replaceChildren();
    return { storage, newer: storage.getItem(DRAFT_KEY)!.replace("a ketone", "newer hint") };
  }
  function start(deps: Partial<BuilderDeps> & { storage: MemoryStorage }): BuilderPage {
    const root = document.createElement("main");
    document.body.append(root);
    const page = mountBuilder(root, {
      createSurface: async (_host, initial) => new FakeBuilderSurface(initial), nameLookup: { lookup: async () => undefined },
      smilesPasteDeps: async () => oclDeps, download: () => undefined, confirm: () => true, saveDelayMs: 0, ...deps
    });
    mounted.push({ page, surface: undefined as unknown as FakeBuilderSurface, root, downloads: [], storage: deps.storage });
    return page;
  }
  const hideAndLeave = () => {
    Object.defineProperty(document, "visibilityState", { value: "hidden", configurable: true });
    try {
      document.dispatchEvent(new Event("visibilitychange"));
    } finally {
      delete (document as { visibilityState?: string }).visibilityState;
    }
    window.dispatchEvent(new Event("pagehide"));
  };

  it("while the canvas loads", async () => {
    const { storage, newer } = await drafts();
    const code = gate();
    start({ storage, loadSurface: () => code.promise });
    storage.setItem(DRAFT_KEY, newer);
    const writes = vi.spyOn(storage, "setItem");
    hideAndLeave();
    expect(writes).not.toHaveBeenCalled();
    expect(storage.getItem(DRAFT_KEY)).toBe(newer);
    code.open();
  });

  it("while it waits to retry a file that would not load", async () => {
    const { storage, newer } = await drafts();
    const waiting = gate();
    const backingOff = gate();
    start({
      storage, loadSurface: vi.fn().mockRejectedValueOnce(chunkError()).mockResolvedValue(undefined),
      loadRetry: { ...noWait, delay: () => { backingOff.open(); return waiting.promise; } }
    });
    await backingOff.promise;
    storage.setItem(DRAFT_KEY, newer);
    const writes = vi.spyOn(storage, "setItem");
    hideAndLeave();
    expect(writes).not.toHaveBeenCalled();
    expect(storage.getItem(DRAFT_KEY)).toBe(newer);
    waiting.open();
  });

  it("when idle with its canvas up, while a pending edit is still flushed on pagehide and on hiding", async () => {
    const { storage, newer } = await drafts();
    const { page } = await mount({ storage, saveDelayMs: 60_000 });
    await page.settle();
    expect(page.step).toBe(2);
    storage.setItem(DRAFT_KEY, newer);
    const writes = vi.spyOn(storage, "setItem");
    hideAndLeave();
    expect(writes).not.toHaveBeenCalled();
    expect(storage.getItem(DRAFT_KEY)).toBe(newer);
    type(tiles()[0]!.querySelector<HTMLInputElement>(".b-hint")!, "this tab's edit");
    window.dispatchEvent(new Event("pagehide"));
    expect(writes).toHaveBeenCalledTimes(1);
    expect(JSON.parse(storage.getItem(DRAFT_KEY)!).problems[0].hint).toBe("this tab's edit");
    type(tiles()[0]!.querySelector<HTMLInputElement>(".b-hint")!, "hidden edit");
    hideAndLeave();
    expect(writes).toHaveBeenCalledTimes(2);
    expect(JSON.parse(storage.getItem(DRAFT_KEY)!).problems[0].hint).toBe("hidden edit");
  });

  it("leaves no draft behind after Start over while the canvas loads", async () => {
    const { storage } = await drafts();
    const code = gate();
    const page = start({ storage, loadSurface: () => code.promise });
    byId("b-start-over").click();
    await new Promise(resolve => setTimeout(resolve, 0));
    hideAndLeave();
    expect(storage.getItem(DRAFT_KEY)).toBeNull();
    code.open();
    await page.ready;
    await page.settle();
    hideAndLeave();
    expect(storage.getItem(DRAFT_KEY)).toBeNull();
  });
});

describe("S: Done's report once the set has changed", () => {
  const report = () => byId("b-done-report");
  const againButton = () => [...report().querySelectorAll("button")].find(entry => entry.textContent === "Download again");
  async function done(page: BuilderPage, downloads: string[]) {
    const count = downloads.length;
    await click(page, byId("b-done"));
    expect(downloads).toHaveLength(count + 1);
    expect(againButton()).toBeDefined();
  }
  const expectStale = () => {
    expect(report().textContent).toBe(DONE_STALE);
    expect(againButton()).toBeUndefined();
  };

  it("replaces the ready report after a Start here tap, a bond tap and a name edit; an unchanged set keeps it", async () => {
    const { surface, page, downloads } = await mount();
    const [id] = place(surface, "CCNCC");
    await next(page);
    const tile = () => tileOf(page, id!);
    type(tile().querySelector<HTMLInputElement>(".b-name")!, "diethylamine");
    await done(page, downloads);
    const molecule = cutTarget(canonical("CCNCC")).molecule;
    const nitrogen = Array.from({ length: molecule.getAllAtoms() }, (_, atom) => atom).find(atom => molecule.getAtomLabel(atom) === "N")!;
    tile().querySelector<SVGElement>(`[data-atom="${nitrogen}"]`)!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await page.settle();
    expectStale();

    await done(page, downloads);
    const bond = Object.values(page.state.problems)[0]!.cuts[0]!;
    tile().querySelector<SVGElement>(`[data-bond="${bond}"]`)!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await page.settle();
    expectStale();

    await done(page, downloads);
    // An edit that leaves the set as it was (the Start here atom tapped again) keeps the report.
    tile().querySelector<SVGElement>(`[data-atom="${nitrogen}"]`)!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await page.settle();
    expect(againButton()).toBeDefined();
    type(tile().querySelector<HTMLInputElement>(".b-name")!, "N-ethylethanamine");
    await page.settle();
    expectStale();
    await done(page, downloads);
    expect(downloads.at(-1)).toContain("N-ethylethanamine");
  });

  it("replaces it after a hint, a time limit, a move or a level title", async () => {
    const { surface, page, downloads } = await mount();
    place(surface, "CCOC(C)=O", "CC(C)=O");
    await next(page);
    const edits = [
      () => type(tiles()[0]!.querySelector<HTMLInputElement>(".b-hint")!, "Pear drops"),
      () => type(tiles()[0]!.querySelector<HTMLInputElement>(".b-time")!, "40"),
      () => tiles()[0]!.querySelector<HTMLButtonElement>(".b-down")!.click(),
      () => type(document.querySelector<HTMLInputElement>(".b-level-title input")!, "Esters and ketones")
    ];
    for (const edit of edits) {
      await done(page, downloads);
      edit();
      await page.settle();
      expectStale();
    }
  });

  it("leaves a Fix these first list as it is, and says SET_CHANGED for an edit made while Done runs", async () => {
    const { surface, page, downloads } = await mount({ nameLookup: { lookup: async () => undefined } });
    place(surface, "CC(C)=O");
    await next(page);
    await click(page, byId("b-done"));
    expect(downloads).toEqual([]);
    const issues = report().textContent;
    expect(issues).toContain("Fix these first");
    type(tiles()[0]!.querySelector<HTMLInputElement>(".b-hint")!, "a ketone");
    await page.settle();
    expect(report().textContent).toBe(issues);

    type(tiles()[0]!.querySelector<HTMLInputElement>(".b-name")!, "acetone");
    byId("b-done").click();
    type(tiles()[0]!.querySelector<HTMLInputElement>(".b-hint")!, "changed meanwhile");
    await page.settle();
    expect(downloads).toEqual([]);
    expect(report().textContent).toBe(SET_CHANGED);
  });
});

describe("T: a canvas that failed says why, and is logged", () => {
  const chunkError = () => new TypeError("Importing a module script failed.");
  const noWait = { delay: async (_ms: number) => undefined, loadStylesheet: async (_href: string) => undefined };
  let logged: ReturnType<typeof vi.spyOn>;
  beforeEach(() => { logged = vi.spyOn(console, "error").mockImplementation(() => undefined); });
  afterEach(() => logged.mockRestore());

  const cases: [string, () => Pick<BuilderDeps, "loadSurface"> | Pick<BuilderDeps, "createSurface">, () => unknown, string][] = [];
  const fault = new ReferenceError("surface is not defined");
  const missing = chunkError();
  cases.push(["a code file that would not load", () => ({ loadSurface: async () => { throw missing; } }), () => missing, EDITOR_FAILED]);
  cases.push(["a fault in the code", () => ({ loadSurface: async () => { throw fault; } }), () => fault, EDITOR_BROKEN]);
  cases.push(["createSurface, with a file that would not load", () => ({ createSurface: async () => { throw missing; } }), () => missing, EDITOR_FAILED]);
  cases.push(["createSurface, with a fault", () => ({ createSurface: async () => { throw fault; } }), () => fault, EDITOR_BROKEN]);

  for (const [label, deps, error, sentence] of cases) {
    it(`${label}: the canvas, the line beside Next and Add all give the one sentence, and the console the error`, async () => {
      const { page } = await mount({ ...deps(), loadRetry: noWait });
      const editor = byId("b-editor").textContent!;
      expect(editor).toContain(sentence);
      expect(byId("b-next-reason").textContent).toBe(sentence);
      if (sentence === EDITOR_BROKEN) {
        expect(editor).not.toMatch(/connection/i);
        expect(sentence).not.toMatch(/connection/i);
      }
      expect(logged).toHaveBeenCalledTimes(1);
      expect(logged.mock.calls[0]![0]).toMatch(/^Problem Setter: /);
      expect(logged.mock.calls[0]).toContain(error());
      byId<HTMLTextAreaElement>("b-paste-box").value = "CCO";
      await click(page, byId("b-paste-add"));
      expect(byId("b-import-report").textContent).toContain(sentence);
      expect(byId("b-import-report").textContent).not.toContain(EDITOR_LOADING);
    });
  }

  it("Add while the canvas is still loading still says it is loading", async () => {
    const code = gate();
    const root = document.createElement("main");
    document.body.append(root);
    const page = mountBuilder(root, {
      loadSurface: () => code.promise, createSurface: async () => new FakeBuilderSurface(), nameLookup: { lookup: async () => undefined },
      smilesPasteDeps: async () => oclDeps, download: () => undefined, confirm: () => true, saveDelayMs: 0, storage: new MemoryStorage()
    });
    mounted.push({ page, surface: undefined as unknown as FakeBuilderSurface, root, downloads: [], storage: undefined });
    byId<HTMLTextAreaElement>("b-paste-box").value = "CCO";
    byId("b-paste-add").click();
    while (byId("b-import-report").textContent === "") await new Promise(resolve => setTimeout(resolve, 5));
    expect(byId("b-import-report").textContent).toContain(EDITOR_LOADING);
    code.open();
    await page.ready;
    expect(logged).not.toHaveBeenCalled();
  });
});

describe("U: a tab writes or removes only its own draft", () => {
  /** A saved Step 2 draft with one problem and a hint, and the newer draft another tab saves over it. */
  async function drafts() {
    const storage = new MemoryStorage();
    const { page, surface } = await mount({ storage });
    place(surface, ACETONE);
    await next(page);
    type(tiles()[0]!.querySelector<HTMLInputElement>(".b-hint")!, "a ketone");
    await page.settle();
    page.dispose();
    mounted = [];
    document.body.replaceChildren();
    return { storage, own: storage.getItem(DRAFT_KEY)!, newer: storage.getItem(DRAFT_KEY)!.replace("a ketone", "newer hint") };
  }
  /** A page whose canvas is not awaited; saves wait a minute unless flushed. */
  function start(deps: Partial<BuilderDeps> & { storage: MemoryStorage }): BuilderPage {
    const root = document.createElement("main");
    document.body.append(root);
    const page = mountBuilder(root, {
      createSurface: async (_host, initial) => new FakeBuilderSurface(initial), nameLookup: { lookup: async smiles => NAMES[smiles] },
      smilesPasteDeps: async () => oclDeps, download: () => undefined, confirm: () => true, saveDelayMs: 60_000, ...deps
    });
    mounted.push({ page, surface: undefined as unknown as FakeBuilderSurface, root, downloads: [], storage: deps.storage });
    return page;
  }
  const hideAndLeave = () => {
    Object.defineProperty(document, "visibilityState", { value: "hidden", configurable: true });
    try {
      document.dispatchEvent(new Event("visibilitychange"));
    } finally {
      delete (document as { visibilityState?: string }).visibilityState;
    }
    window.dispatchEvent(new Event("pagehide"));
  };
  const hints = (storage: MemoryStorage) => (JSON.parse(storage.getItem(DRAFT_KEY)!).problems as { hint: string }[]).map(problem => problem.hint);
  const unmount = () => {
    for (const entry of mounted) entry.page.dispose();
    mounted = [];
    document.body.replaceChildren();
  };

  it("an idle tab's blank canvas, published late, leaves the draft another tab saved", async () => {
    const { storage, newer } = await drafts();
    storage.removeItem(DRAFT_KEY);
    const canvas = new FakeBuilderSurface();
    canvas.ready = false;
    canvas.document = undefined;
    const page = start({ storage, createSurface: async () => canvas });
    await page.ready;
    storage.setItem(DRAFT_KEY, newer);
    canvas.document = emptyGameDocument("late");
    canvas.ready = true;
    canvas.selectTool("bond-1");
    hideAndLeave();
    await page.settle();
    expect(storage.getItem(DRAFT_KEY)).toBe(newer);
  });

  it("a restored Step 2 whose cuts are checked again, unchanged, leaves the draft another tab saved meanwhile", async () => {
    const { storage, newer } = await drafts();
    const opened = gate();
    const page = start({ storage, createSurface: async (_host, initial) => { await opened.promise; return new FakeBuilderSurface(initial); } });
    storage.setItem(DRAFT_KEY, newer);
    opened.open();
    await page.ready;
    await page.settle();
    expect(page.step).toBe(2);
    expect(byId<HTMLButtonElement>("b-done").disabled).toBe(false);
    hideAndLeave();
    expect(storage.getItem(DRAFT_KEY)).toBe(newer);
  });

  it("a restored draft that reads differently once rebuilt and checked is not written, and the next edit is", async () => {
    const storage = new MemoryStorage();
    const first = await mount({ storage });
    const [ester, ketone] = place(first.surface, "CCOC(C)=O", "CC(C)=O");
    await next(first.page);
    const id = Object.values(first.page.state.problems).find(problem => problem.objectId === ester)!.id;
    const cut = first.page.state.problems[id]!.cuts[0]!;
    tileOf(first.page, ester!).querySelector<SVGElement>(`[data-bond="${cut}"]`)!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await first.page.settle();
    unmount();
    const newer = storage.getItem(DRAFT_KEY)!.replace(/"hint":""/, '"hint":"newer hint"');
    expect(newer).toContain("newer hint");
    const opened = gate();
    const real = createBuilderChecks();
    // The editor publishes its own copy of the drawing (here without the ketone), and the moved cuts are refused.
    const page = start({
      storage, checks: { ...real, checkCuts: async () => ({ status: "refused", reason: CANNOT_JOIN }) },
      createSurface: async (_host, initial) => {
        await opened.promise;
        return new FakeBuilderSurface({ ...initial!, pages: initial!.pages.map(entry => ({ ...entry, objects: entry.objects.filter(object => object.id !== ketone) })) });
      }
    });
    storage.setItem(DRAFT_KEY, newer);
    opened.open();
    await page.ready;
    await page.settle();
    expect(Object.values(page.state.problems).map(problem => problem.objectId)).toEqual([ester]);
    expect(page.state.problems[id]!.cutsNote).toBe(SAVED_CUTS_NOTE);
    hideAndLeave();
    expect(storage.getItem(DRAFT_KEY)).toBe(newer);
    // This tab's own edit is written, whole.
    type(tileOf(page, ester!).querySelector<HTMLInputElement>(".b-hint")!, "this tab's edit");
    hideAndLeave();
    expect(hints(storage)).toEqual(["this tab's edit"]);
    real.dispose();
  });

  it("Start over while the canvas loads leaves a draft another tab saved since", async () => {
    const { storage, newer } = await drafts();
    const code = gate();
    const page = start({ storage, loadSurface: () => code.promise });
    storage.setItem(DRAFT_KEY, newer);
    byId("b-start-over").click();
    expect(storage.getItem(DRAFT_KEY)).toBe(newer);
    code.open();
    await page.ready;
    await page.settle();
    hideAndLeave();
    expect(storage.getItem(DRAFT_KEY)).toBe(newer);
  });

  it("a drawing the editor refuses to reopen leaves a draft another tab saved since", async () => {
    const { storage, newer } = await drafts();
    const code = gate();
    const page = start({
      storage, loadSurface: () => code.promise,
      createSurface: async (_host, initial) => {
        if (initial) throw Object.assign(new Error("changed on the way in"), { name: DRAFT_RESTORE_REFUSED });
        return new FakeBuilderSurface();
      }
    });
    storage.setItem(DRAFT_KEY, newer);
    code.open();
    await page.ready;
    await page.settle();
    expect(byId("b-notice").textContent).toBe(DRAFT_RESTORE_REFUSED_NOTICE);
    hideAndLeave();
    expect(storage.getItem(DRAFT_KEY)).toBe(newer);
  });

  it("Start over before the editor is ready: its own draft goes, the canvas opens empty with Next off, and nothing is written", async () => {
    const { storage, newer } = await drafts();
    const created = gate<FakeBuilderSurface>();
    const page = start({
      storage,
      createSurface: async (_host, initial) => {
        const canvas = new FakeBuilderSurface(initial);
        canvas.ready = false;
        // As the editor: nothing to clear until it is ready.
        const newProblem = canvas.newProblem.bind(canvas);
        canvas.newProblem = () => { if (canvas.ready) newProblem(); };
        created.open(canvas);
        return canvas;
      }
    });
    const canvas = await created.promise;
    // The page holds the canvas, and waits for it to be ready.
    await new Promise(resolve => setTimeout(resolve, 0));
    byId("b-start-over").click();
    expect(storage.getItem(DRAFT_KEY)).toBeNull();
    storage.setItem(DRAFT_KEY, newer);
    hideAndLeave();
    expect(storage.getItem(DRAFT_KEY)).toBe(newer);
    canvas.ready = true;
    canvas.selectTool("bond-1");
    expect(canvas.document!.pages.flatMap(entry => entry.objects)).toEqual([]);
    expect(byId<HTMLButtonElement>("b-next").disabled).toBe(true);
    expect(byId("b-next-reason").textContent).toBe(NO_MOLECULES);
    await page.settle();
    hideAndLeave();
    expect(storage.getItem(DRAFT_KEY)).toBe(newer);
  });

  it("Start over removes this tab's own draft, and a reload straight after opens empty", async () => {
    const { storage } = await drafts();
    const { page, surface } = await mount({ storage });
    expect(page.step).toBe(2);
    await click(page, byId("b-start-over"));
    hideAndLeave();
    expect(storage.getItem(DRAFT_KEY)).toBeNull();
    expect(surface.canClear).toBe(false);
    unmount();
    const again = await mount({ storage });
    expect(again.page.step).toBe(1);
    expect(again.surface.canClear).toBe(false);
    expect(byId("b-notice").textContent).toBe("");
  });

  it("saves an edit undone back to the state it loaded", async () => {
    const { storage } = await drafts();
    const { page } = await mount({ storage });
    const hint = tiles()[0]!.querySelector<HTMLInputElement>(".b-hint")!;
    type(hint, "changed");
    await page.settle();
    expect(hints(storage)).toEqual(["changed"]);
    type(hint, "a ketone");
    await page.settle();
    expect(hints(storage)).toEqual(["a ketone"]);
  });

  it("a set emptied by hand removes this tab's draft, and leaves one another tab saved since", async () => {
    const { storage, newer } = await drafts();
    storage.removeItem(DRAFT_KEY);
    const { page, surface } = await mount({ storage });
    const [first] = place(surface, ACETONE);
    await page.settle();
    expect(storage.getItem(DRAFT_KEY)).not.toBeNull();
    surface.erase(first!);
    await page.settle();
    expect(storage.getItem(DRAFT_KEY)).toBeNull();
    const [second] = place(surface, ACETONE);
    await page.settle();
    storage.setItem(DRAFT_KEY, newer);
    surface.erase(second!);
    await page.settle();
    expect(storage.getItem(DRAFT_KEY)).toBe(newer);
    // Drawn again: a real edit, written over the other tab's.
    place(surface, ACETONE);
    await page.settle();
    expect(JSON.parse(storage.getItem(DRAFT_KEY)!).step).toBe(1);
  });

  it("tries a save that failed on full storage again, even with the same text", async () => {
    const { storage } = await drafts();
    const { page } = await mount({ storage });
    const hint = tiles()[0]!.querySelector<HTMLInputElement>(".b-hint")!;
    storage.failWith = Object.assign(new Error("exceeded the quota"), { name: "QuotaExceededError" });
    type(hint, "kept");
    await page.settle();
    expect(byId("b-notice").textContent).toContain(STORAGE_FULL_NOTICE);
    storage.failWith = undefined;
    type(hint, "kept");
    await page.settle();
    expect(hints(storage)).toEqual(["kept"]);
    expect(byId("b-notice").textContent).not.toContain(STORAGE_FULL_NOTICE);
  });

  it("saves the first edit after a corrupt draft was discarded", async () => {
    const storage = new MemoryStorage();
    storage.data.set(DRAFT_KEY, '{"format":"chemdraft-builder-draft.v1","step":2');
    const { page, surface } = await mount({ storage });
    expect(byId("b-notice").textContent).toContain(CORRUPT_DRAFT_NOTICE);
    expect(storage.getItem(DRAFT_KEY)).toBeNull();
    place(surface, ACETONE);
    await page.settle();
    unmount();
    const again = await mount({ storage });
    expect(countCanvasMolecules(again.surface.document!)).toBe(1);
  });

  /** A saved Step 2 draft with one problem whose name was never found, so a restore looks it up again. */
  async function unnamed() {
    const storage = new MemoryStorage();
    const { page, surface } = await mount({ storage, nameLookup: { lookup: async () => undefined } });
    place(surface, ACETONE);
    await next(page);
    unmount();
    expect(JSON.parse(storage.getItem(DRAFT_KEY)!).problems[0].name).toBe("");
    return storage;
  }
  const names = (storage: MemoryStorage) => (JSON.parse(storage.getItem(DRAFT_KEY)!).problems as { name: string }[]).map(problem => problem.name);

  it("a name looked up after this tab's edit was flushed leaves the newer draft another tab saved meanwhile", async () => {
    const storage = await unnamed();
    const lookup = gate<string | undefined>();
    const a = start({ storage, nameLookup: { lookup: () => lookup.promise } });
    await a.ready;
    type(tiles()[0]!.querySelector<HTMLInputElement>(".b-hint")!, "A hint");
    hideAndLeave();
    expect(hints(storage)).toEqual(["A hint"]);
    const aRoot = mounted.find(entry => entry.page === a)!.root;
    aRoot.remove();
    const b = start({ storage, nameLookup: { lookup: async () => undefined } });
    await b.ready;
    type(tiles()[0]!.querySelector<HTMLInputElement>(".b-hint")!, "B hint");
    await b.settle();
    expect(hints(storage)).toEqual(["B hint"]);
    lookup.open("acetone");
    await a.settle();
    expect(Object.values(a.state.problems).map(problem => problem.name)).toEqual(["acetone"]);
    expect(hints(storage)).toEqual(["B hint"]);
    expect(names(storage)).toEqual([""]);
  });

  it("a name looked up for a restored draft is saved when no other tab has saved, and survives a reload", async () => {
    const storage = await unnamed();
    await mount({ storage });
    expect(names(storage)).toEqual(["acetone"]);
    unmount();
    const again = await mount({ storage, nameLookup: { lookup: async () => undefined } });
    expect(Object.values(again.page.state.problems).map(problem => problem.name)).toEqual(["acetone"]);
  });

  it("an edit undone back to the state it loaded, after another tab saved, is written: the last edit wins", async () => {
    const { storage, newer } = await drafts();
    const { page } = await mount({ storage });
    const hint = tiles()[0]!.querySelector<HTMLInputElement>(".b-hint")!;
    type(hint, "changed");
    await page.settle();
    expect(hints(storage)).toEqual(["changed"]);
    storage.setItem(DRAFT_KEY, newer);
    type(hint, "a ketone");
    await page.settle();
    expect(hints(storage)).toEqual(["a ketone"]);
  });

  it("an edit whose save failed is still waiting: a later change the page made by itself writes it over another tab's draft", async () => {
    const storage = await unnamed();
    const lookup = gate<string | undefined>();
    const page = start({ storage, nameLookup: { lookup: () => lookup.promise } });
    await page.ready;
    storage.failWith = Object.assign(new Error("exceeded the quota"), { name: "QuotaExceededError" });
    type(tiles()[0]!.querySelector<HTMLInputElement>(".b-hint")!, "kept");
    hideAndLeave();
    expect(byId("b-notice").textContent).toContain(STORAGE_FULL_NOTICE);
    expect(hints(storage)).toEqual([""]);
    storage.failWith = undefined;
    const newer = storage.getItem(DRAFT_KEY)!.replace('"hint":""', '"hint":"newer hint"');
    storage.setItem(DRAFT_KEY, newer);
    lookup.open("acetone");
    await page.settle();
    expect(hints(storage)).toEqual(["kept"]);
    expect(names(storage)).toEqual(["acetone"]);
    expect(byId("b-notice").textContent).not.toContain(STORAGE_FULL_NOTICE);
  });

  it("a canvas that does not serialize is not saved, with the denied notice, and the save never throws", async () => {
    const storage = new MemoryStorage();
    const { page, surface } = await mount({ storage });
    place(surface, ACETONE);
    await page.settle();
    const before = storage.getItem(DRAFT_KEY);
    expect(before).not.toBeNull();
    const drawn = surface.document!;
    const bracket = { id: "b1", type: "bracket", x: 0, y: 0, width: 10, height: 40 } as unknown as DocumentObject;
    surface.commit({ ...drawn, pages: drawn.pages.map((entry, index) => (index === 0 ? { ...entry, objects: [...entry.objects, bracket] } : entry)) });
    await page.settle();
    hideAndLeave();
    expect(storage.getItem(DRAFT_KEY)).toBe(before);
    expect(byId("b-notice").textContent).toContain(STORAGE_DENIED_NOTICE);
    // The bracket undone: the edit is saved, and the notice goes.
    surface.undo();
    place(surface, ACETONE);
    await page.settle();
    expect(countCanvasMolecules(deserializeDocument(JSON.parse(storage.getItem(DRAFT_KEY)!).document))).toBe(2);
    expect(byId("b-notice").textContent).not.toContain(STORAGE_DENIED_NOTICE);
  });

  it("with real edits in two tabs, the last edit wins", async () => {
    const { storage, newer } = await drafts();
    const { page } = await mount({ storage });
    const hint = tiles()[0]!.querySelector<HTMLInputElement>(".b-hint")!;
    // The other tab edits, then this one: this one's is written.
    storage.setItem(DRAFT_KEY, newer);
    type(hint, "this tab's edit");
    await page.settle();
    expect(hints(storage)).toEqual(["this tab's edit"]);
    // The other tab edits again; this one, idle, leaves it.
    storage.setItem(DRAFT_KEY, newer);
    hideAndLeave();
    expect(storage.getItem(DRAFT_KEY)).toBe(newer);
    // Then this tab edits, back to the text it loaded: written, as the last edit.
    type(hint, "a ketone");
    await page.settle();
    expect(hints(storage)).toEqual(["a ketone"]);
  });
});
