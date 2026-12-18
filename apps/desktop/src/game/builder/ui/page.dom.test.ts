// @vitest-environment jsdom
/**
 * The problem-set builder page on a stand-in canvas (testSurface.ts): Step 1's paste routing and imports, Next,
 * the problem tiles (cuts, names, stereo, levels and moves), Back, the draft in storage, Start over, and Done,
 * whose downloaded text must parse in the game with zero notices (plan decision 4).
 */
import { applyPatch, type ChemDraftDocument, type MoleculeObject } from "@chemdraft/chem-core";
import { createSmilesMolecule, SMILES_PASTE_SOURCE } from "@chemdraft/document-workflow-core";
import { depictSmiles2D } from "@chemdraft/ocl-adapter";
import * as OCL from "openchemlib";
import { afterEach, describe, expect, it, vi } from "vitest";
import { parseStructuresFile } from "../../mark/structuresFile";
import { emptyGameDocument } from "../../mark/molecule";
import { CANNOT_JOIN, cuttableBonds, defaultCuts, NOT_SINGLE, toggleCut } from "../core/cuts";
import { FOREIGN_PASTE, type SmilesPasteDeps } from "../core/importStructures";
import type { NameLookup } from "../core/nameLookup";
import { STEREO_REFUSAL } from "../core/readMolecule";
import { checkBuilderSet } from "../core/writeStructuresFile";
import { CORRUPT_DRAFT_NOTICE, DRAFT_KEY, STORAGE_DENIED_NOTICE, STORAGE_FULL_NOTICE } from "./draft";
import { PASTE_HELP } from "./markup";
import { DONE_HOW_TO, mountBuilder, START_OVER_QUESTION, type BuilderDeps, type BuilderPage } from "./page";
import { builderSetOf } from "./state";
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
    expect(byId("b-done-report").textContent).toMatch(/^structures\.js is downloaded: 2 levels, 4 problems/);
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

  it("refuses a set of more than 60 problems", async () => {
    const { surface, page, downloads } = await mount({ nameLookup: { lookup: async () => "x" } });
    place(surface, ...Array.from({ length: 61 }, () => "CCO"));
    await next(page);
    expect(byId("b-count").textContent).toContain("61 problems");
    await click(page, byId("b-done"));
    expect(downloads).toEqual([]);
    expect(byId("b-done-report").textContent).toMatch(/60/);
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
    const draft = JSON.parse(storage!.data.get(DRAFT_KEY)!);
    expect(draft.problems).toEqual([]);
  });
});

it("keeps default cuts that pass the faithful check (the tiles' starting state)", () => {
  expect(defaultCuts(ETHYL_ACETATE)?.cuts.length).toBeGreaterThan(0);
});
