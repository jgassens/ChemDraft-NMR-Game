/**
 * The problem-set builder page (/builder/): Step 1, the canvas (ChemDraft's editor, the game's surface) with a
 * small toolbar, a paste box and an upload; Step 2, the problems by level, each a tile whose bonds are tapped to
 * cut; Done, which writes structures.js, parses that exact text with the game's own reader and downloads it only
 * when the game would read it with no notices (core/writeStructuresFile.ts, checkBuilderSet).
 *
 * Everything the page needs from outside (the editor, the name lookup, storage, SMILES paste, the download) is
 * injected, so the page runs in tests on a stand-in canvas.
 *
 * Paste: the editor has no paste of its own here (windowPaste: false). The page takes a paste only while the
 * canvas or the paste box has focus, so the name, hint and other text boxes keep their native paste.
 */
import { createEmptyDocument, type ChemDraftDocument, type MoleculeObject } from "@chemdraft/chem-core";
import { markToolForKey, type DrawTool, type EditorSurface } from "../../mark/drawSurface";
import { pageMolecules } from "../../mark/molecule";
import { toggleCut, fragmentsForCuts, type BuilderFragments } from "../core/cuts";
import {
  FOREIGN_PASTE, importPastedPng, importPastedText, importStructureFile, MAX_IMPORT_BYTES, TOO_LARGE, type ImportResult, type SmilesPasteDeps
} from "../core/importStructures";
import type { NameLookup } from "../core/nameLookup";
import { readBuilderCanvas } from "../core/readMolecule";
import { builderSetIssues, checkBuilderSet, MAX_BUILDER_PROBLEMS, type BuilderSetIssue } from "../core/writeStructuresFile";
import { DraggableLevels } from "./drag";
import { drawTile } from "./depiction";
import { clearDraft, draftOfState, loadDraft, saveDraft, type Draft } from "./draft";
import { BUILDER_BODY_HTML, BUILDER_PAGE_TITLE } from "./markup";
import {
  addLevel, builderSetOf, canStep, emptyState, moveProblem, parseTimeLimit, problemEdits, reconcile, removeLevel, removeStereo,
  retitleLevel, stepProblem, updateProblem, type BuilderState, type Problem
} from "./state";

/** The editor surface as the builder uses it: the game's surface, plus redo. */
export interface BuilderSurface extends EditorSurface {
  redo(): void;
}

export interface BuilderDeps {
  /** Mount ChemDraft's editor on `host`, opening `initialDocument` when there is one (a restored draft). */
  createSurface(host: HTMLElement, initialDocument: ChemDraftDocument | undefined): Promise<BuilderSurface>;
  nameLookup: NameLookup;
  /** localStorage, or undefined when the browser denies it. */
  storage: Storage | undefined;
  /** The app's SMILES paste path (appSmilesPasteDeps), loaded on first use. */
  smilesPasteDeps(): Promise<SmilesPasteDeps>;
  /** Save `text` as a file. */
  download(text: string, fileName: string): void;
  /** Ask the tutor to confirm (Start over). */
  confirm(message: string): boolean;
  /** Draft saves are delayed by this many ms (0 in tests). */
  saveDelayMs?: number;
}

export const DONE_HOW_TO = [
  "To play it: open NMR Match, press the folder button (Load structures.js) and choose this file.",
  "On your own hosted copy of the game, save it as structures.js beside the game's index.html instead.",
  "A downloaded file beside this builder page does nothing."
];
export const START_OVER_QUESTION = "Start over? This deletes the canvas, every problem and its edits.";
export const NO_MOLECULES = "Add a molecule to the canvas first.";
export const EDITOR_LOADING = "The drawing canvas is still loading.";
export const EDITOR_FAILED = "The drawing canvas could not be loaded. Check the connection and reload the page.";
export const NOT_FOCUSED_PASTE = "Click the canvas or the paste box first, then paste.";

export interface BuilderPage {
  /** Resolves once the editor has loaded (or failed to). */
  readonly ready: Promise<void>;
  readonly state: BuilderState;
  readonly step: 1 | 2;
  /** Pending work (reads, imports, saves) finished: for tests. */
  settle(): Promise<void>;
  dispose(): void;
}

/** A document holding each molecule on a page of its own (the append source that places each one separately). */
export function oneMoleculePerPage(molecules: readonly MoleculeObject[]): ChemDraftDocument {
  const empty = createEmptyDocument();
  const page = empty.pages[0]!;
  return { ...empty, pages: molecules.map((molecule, index) => ({ ...page, id: `${page.id}-${index + 1}`, objects: [molecule] })) };
}

const nextFrame = (win: Window) => new Promise<void>(resolve => {
  if (typeof win.requestAnimationFrame === "function") win.requestAnimationFrame(() => setTimeout(resolve, 0));
  else setTimeout(resolve, 0);
});

function element<T extends HTMLElement>(root: ParentNode, selector: string): T {
  const found = root.querySelector<T>(selector);
  if (!found) throw new Error(`The builder page is missing ${selector}.`);
  return found;
}

export function mountBuilder(root: HTMLElement, deps: BuilderDeps): BuilderPage {
  const doc = root.ownerDocument;
  const win = doc.defaultView ?? window;
  doc.title = BUILDER_PAGE_TITLE;
  root.innerHTML = BUILDER_BODY_HTML;
  const $ = <T extends HTMLElement>(id: string) => element<T>(root, `#${id}`);
  const notice = $("b-notice");
  const step1 = $("b-step1");
  const step2 = $("b-step2");
  const editorHost = $("b-editor");
  const toolbar = $("b-toolbar");
  const pasteBox = $<HTMLTextAreaElement>("b-paste-box");
  const fileInput = $<HTMLInputElement>("b-file");
  const importReport = $("b-import-report");
  const nextButton = $<HTMLButtonElement>("b-next");
  const nextReason = $("b-next-reason");
  const levelsHost = $("b-levels");
  const doneReport = $("b-done-report");
  const countLabel = $("b-count");

  let state: BuilderState = emptyState();
  let step: 1 | 2 = 1;
  let surface: BuilderSurface | undefined;
  let surfaceFailed = false;
  let disposed = false;
  const pending = new Set<Promise<unknown>>();
  const track = <T>(promise: Promise<T>) => {
    pending.add(promise);
    void promise.finally(() => pending.delete(promise)).catch(() => undefined);
    return promise;
  };
  const cleanup: (() => void)[] = [];
  const listen = <K extends keyof WindowEventMap>(target: Window | Document | HTMLElement, type: K | string, handler: (event: never) => void, options?: AddEventListenerOptions | boolean) => {
    target.addEventListener(type, handler as EventListener, options);
    cleanup.push(() => target.removeEventListener(type, handler as EventListener, options));
  };

  const notices = new Map<string, string>();
  const showNotices = () => {
    const text = [...notices.values()].join(" ");
    notice.textContent = text;
    notice.hidden = text === "";
  };
  const setNotice = (key: string, text: string | undefined) => {
    if (text) notices.set(key, text);
    else notices.delete(key);
    showNotices();
  };

  // ---------------------------------------------------------------------------------------------------------
  // Draft

  let restored: Draft | undefined;
  const loaded = loadDraft(deps.storage);
  if (loaded.status === "loaded") restored = loaded.draft;
  else if (loaded.status === "corrupt") setNotice("draft-read", loaded.notice);
  else if (loaded.status === "denied") setNotice("storage", loaded.notice);

  let saveTimer: ReturnType<typeof setTimeout> | undefined;
  let lastDocument: ChemDraftDocument | undefined = restored?.document;
  const saveNow = () => {
    saveTimer = undefined;
    if (disposed) return;
    const problems = Object.values(state.problems).map(problemEdits);
    const failure = saveDraft(deps.storage, draftOfState(step, surface?.document ?? lastDocument, state, problems));
    setNotice("storage", failure);
  };
  const scheduleSave = () => {
    if (disposed) return;
    if (saveTimer !== undefined) clearTimeout(saveTimer);
    saveTimer = setTimeout(saveNow, deps.saveDelayMs ?? 400);
  };
  cleanup.push(() => { if (saveTimer !== undefined) clearTimeout(saveTimer); });

  // ---------------------------------------------------------------------------------------------------------
  // Step 1: the canvas

  const toolButtons = [...toolbar.querySelectorAll<HTMLButtonElement>("[data-builder-tool]")];
  const undoButton = $<HTMLButtonElement>("b-undo");
  const redoButton = $<HTMLButtonElement>("b-redo");
  const updateStep1 = () => {
    const ready = !!surface?.ready;
    for (const button of [...toolButtons, undoButton, redoButton]) button.disabled = !ready;
    const tool = surface?.tool;
    for (const button of toolButtons) button.setAttribute("aria-pressed", String(ready && button.dataset.builderTool === tool));
    const document = surface?.document;
    const count = document ? readCount(document) : 0;
    const reason = surfaceFailed ? EDITOR_FAILED : !ready ? EDITOR_LOADING : count === 0 ? NO_MOLECULES : "";
    nextButton.disabled = reason !== "" || reading;
    nextReason.textContent = reason;
  };
  const readCount = (document: ChemDraftDocument) => pageMolecules(document).length;
  let reading = false;

  const ready = (async () => {
    try {
      const created = await deps.createSurface(editorHost, restored?.document);
      if (disposed) {
        created.dispose();
        return;
      }
      surface = created;
      editorHost.querySelector(".b-editor-loading")?.remove();
      cleanup.push(created.subscribe(() => {
        updateStep1();
        const document = created.document;
        if (document && document !== lastDocument && created.ready) {
          lastDocument = document;
          scheduleSave();
        }
      }));
      if ((step as 1 | 2) === 2) created.setActive(false);
      updateStep1();
    } catch {
      surfaceFailed = true;
      const loading = editorHost.querySelector(".b-editor-loading");
      if (loading) loading.textContent = EDITOR_FAILED;
      updateStep1();
    }
  })();
  void track(ready);

  for (const button of toolButtons) {
    button.addEventListener("click", () => {
      if (surface?.ready) surface.selectTool(button.dataset.builderTool as DrawTool);
      updateStep1();
    });
  }
  undoButton.addEventListener("click", () => surface?.undo());
  redoButton.addEventListener("click", () => surface?.redo());
  // Mark's tool keys (1, 2, 3, E) while drawing, as in the game's Draw mode.
  listen(win, "keydown", (event: KeyboardEvent) => {
    if (step !== 1 || !surface?.ready) return;
    const tool = markToolForKey(event);
    if (!tool) return;
    event.preventDefault();
    surface.selectTool(tool);
  });

  // Paste is taken while the canvas (or the paste box) is the place the tutor is working in.
  let canvasEngaged = false;
  listen(doc, "pointerdown", (event: PointerEvent) => { canvasEngaged = editorHost.contains(event.target as Node); }, true);
  listen(doc, "focusin", (event: FocusEvent) => {
    const target = event.target as Node;
    if (!editorHost.contains(target)) canvasEngaged = false;
    else canvasEngaged = true;
  }, true);

  const showImport = (results: { label: string; result: ImportResult; appended?: string }[]) => {
    importReport.replaceChildren();
    for (const { label, result, appended } of results) {
      const block = doc.createElement("div");
      block.className = "b-report-block";
      const heading = doc.createElement("p");
      heading.className = "b-report-heading";
      const count = result.molecules.length;
      heading.textContent = appended
        ? `${label}: not added. ${appended}`
        : count > 0 ? `${label}: ${count} molecule${count === 1 ? "" : "s"} added.` : `${label}: nothing added.`;
      block.append(heading);
      const list = doc.createElement("ul");
      for (const refused of result.refused) {
        const item = doc.createElement("li");
        item.className = "b-refused";
        item.textContent = refused.item === label ? refused.reason : `${refused.item}: ${refused.reason}`;
        list.append(item);
      }
      for (const note of result.notes) {
        const item = doc.createElement("li");
        item.textContent = note;
        list.append(item);
      }
      if (list.childElementCount) block.append(list);
      importReport.append(block);
    }
  };

  /** Put an import's molecules on the canvas as one undo step; why not, when it could not. */
  const append = (result: ImportResult, undoLabel: string): string | undefined => {
    if (result.molecules.length === 0) return undefined;
    if (!surface?.ready) return EDITOR_LOADING;
    // One page per molecule: the editor places each page as its own block, clear of the rest, so molecules that
    // arrive at one spot (every pasted SMILES does) or from several pages of a file never land on each other.
    const outcome = surface.appendDrawing(oneMoleculePerPage(result.molecules), undoLabel);
    if (!outcome.appended) return outcome.reason;
    for (const warning of outcome.warnings) result.notes.push(warning);
    return undefined;
  };

  let smilesDeps: Promise<SmilesPasteDeps> | undefined;
  const importText = async (text: string, label: string) => {
    smilesDeps ??= deps.smilesPasteDeps();
    let result: ImportResult;
    try {
      result = await importPastedText(text, await smilesDeps);
    } catch (error) {
      smilesDeps = undefined;
      result = { molecules: [], refused: [{ item: label, reason: (error as Error).message || "It could not be read." }], notes: [] };
    }
    return result;
  };

  const pasteItems = async (data: DataTransfer | null) => {
    const text = data?.getData("text/plain") ?? "";
    const png = [...(data?.items ?? [])].find(item => item.kind === "file" && item.type === "image/png")?.getAsFile() ?? null;
    let result: ImportResult | undefined;
    if (text.trim() !== "") result = await importText(text, "The paste");
    const foreign = result && result.molecules.length === 0 && result.refused.length === 1 && result.refused[0]!.reason === FOREIGN_PASTE;
    if (png && (!result || foreign)) {
      const fromPng = png.size > MAX_IMPORT_BYTES
        ? { molecules: [], refused: [{ item: "The picture", reason: TOO_LARGE }], notes: [] }
        : importPastedPng(new Uint8Array(await png.arrayBuffer()));
      // Another program's text with its picture: the picture has no ChemDraft drawing either, so say the one line.
      result = foreign && fromPng.molecules.length === 0 ? result : fromPng;
    }
    if (!result) result = { molecules: [], refused: [{ item: "The paste", reason: FOREIGN_PASTE }], notes: [] };
    const appended = append(result, "Paste structures");
    showImport([{ label: "Paste", result, appended }]);
    updateStep1();
  };

  listen(doc, "paste", (event: ClipboardEvent) => {
    if (step !== 1) return;
    const target = event.target as Node | null;
    const inPasteBox = target === pasteBox;
    const inCanvas = (target && editorHost.contains(target)) || (canvasEngaged && (target === doc.body || target === doc.documentElement || target === null));
    if (!inPasteBox && !inCanvas) return;
    // A label being typed on the canvas keeps its own paste.
    if (!inPasteBox && target instanceof HTMLElement && (target.isContentEditable || target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement)) return;
    event.preventDefault();
    event.stopPropagation();
    void track(pasteItems(event.clipboardData));
  }, true);

  $("b-paste-add").addEventListener("click", () => {
    const text = pasteBox.value;
    if (text.trim() === "") {
      showImport([{ label: "Paste", result: { molecules: [], refused: [{ item: "Paste", reason: "Type or paste a SMILES first." }], notes: [] } }]);
      return;
    }
    void track((async () => {
      const result = await importText(text, "The SMILES");
      const appended = append(result, "Add SMILES");
      if (!appended && result.refused.length === 0) pasteBox.value = "";
      showImport([{ label: "SMILES", result, appended }]);
      updateStep1();
    })());
  });

  fileInput.addEventListener("change", () => {
    const files = [...(fileInput.files ?? [])];
    fileInput.value = "";
    if (!files.length) return;
    void track((async () => {
      const reports: { label: string; result: ImportResult; appended?: string }[] = [];
      for (const file of files) {
        const result = file.size > MAX_IMPORT_BYTES
          ? { molecules: [], refused: [{ item: file.name, reason: TOO_LARGE }], notes: [] }
          : importStructureFile(file.name, new Uint8Array(await file.arrayBuffer()));
        const appended = append(result, `Add ${file.name}`);
        reports.push({ label: file.name, result, appended });
      }
      showImport(reports);
      updateStep1();
    })());
  });

  // ---------------------------------------------------------------------------------------------------------
  // Step 2: problems

  const nameRequests = new Map<string, number>();
  let nameCounter = 0;
  const requestName = (problemId: string) => {
    const problem = state.problems[problemId];
    if (!problem?.smiles || problem.nameEdited || problem.name !== "") return;
    const smiles = problem.smiles;
    const token = ++nameCounter;
    nameRequests.set(problemId, token);
    void track(deps.nameLookup.lookup(smiles).then(name => {
      if (disposed || nameRequests.get(problemId) !== token) return;
      nameRequests.delete(problemId);
      const now = state.problems[problemId];
      // A late result is dropped: the tutor typed first, or the target changed.
      if (!name || !now || now.nameEdited || now.name !== "" || now.smiles !== smiles) return;
      state = updateProblem(state, problemId, { name });
      const input = tiles.get(problemId)?.name;
      if (input && input.value === "") input.value = name;
      scheduleSave();
    }));
  };

  interface TileView {
    root: HTMLElement;
    structure: HTMLElement;
    status: HTMLElement;
    issues: HTMLElement;
    name: HTMLInputElement;
    hint: HTMLInputElement;
    time: HTMLInputElement;
    up: HTMLButtonElement;
    down: HTMLButtonElement;
    levelSelect: HTMLSelectElement;
    fields: HTMLElement;
    message?: string;
  }
  const tiles = new Map<string, TileView>();

  const fragmentsOf = (problem: Problem): BuilderFragments | undefined => {
    if (!problem.smiles) return undefined;
    try {
      return fragmentsForCuts(problem.smiles, problem.cuts);
    } catch {
      return undefined;
    }
  };

  const renderStructure = (view: TileView, problem: Problem, focusBond?: number) => {
    view.structure.replaceChildren();
    if (problem.refusal || !problem.smiles) {
      const text = doc.createElement("p");
      text.className = "b-refusal";
      text.textContent = problem.refusal ?? "It cannot be offered.";
      view.structure.append(text);
      if (problem.read.smiles) {
        const smiles = doc.createElement("p");
        smiles.className = "b-smiles";
        smiles.textContent = problem.read.smiles;
        view.structure.append(smiles);
      }
      if (problem.stereoChoice) {
        const button = doc.createElement("button");
        button.type = "button";
        button.className = "b-button b-stereo";
        button.textContent = problem.stereoChoice.kind === "E/Z" ? "Play without E/Z" : "Play without stereo";
        button.addEventListener("click", () => {
          const result = removeStereo(state, problem.id);
          state = result.state;
          const now = state.problems[problem.id]!;
          refreshTile(problem.id);
          if (now.smiles && !now.nameEdited && now.name === "") requestName(problem.id);
          scheduleSave();
          tiles.get(problem.id)?.root.querySelector<HTMLElement>(".b-bond-hit")?.focus();
        });
        view.structure.append(button);
      }
      view.fields.hidden = true;
      return;
    }
    view.fields.hidden = false;
    const fragments = fragmentsOf(problem);
    if (!fragments) {
      const text = doc.createElement("p");
      text.className = "b-refusal";
      text.textContent = "Its pieces cannot be made.";
      view.structure.append(text);
      return;
    }
    const drawing = drawTile(doc, problem.smiles, fragments, problem.name);
    view.structure.append(drawing.element);
    const pieces = doc.createElement("p");
    pieces.className = "b-pieces";
    const count = fragments.templates.length;
    pieces.textContent = count === 1 ? "1 card: the whole molecule (no Start here)." : `${count} cards; Start here: ${fragments.templates[0]!.smiles.replaceAll("[Xe]", "*")}`;
    view.structure.append(pieces);
    if (focusBond !== undefined) view.structure.querySelector<SVGElement>(`[data-bond="${focusBond}"]`)?.focus();
  };

  const statusText = (problem: Problem, message?: string) => {
    const parts: string[] = [];
    if (problem.stereoRemoved) parts.push(problem.stereoRemoved === "E/Z" ? "E/Z removed by you: the game plays it with an open double bond." : "Stereo removed by you: the game plays it without its configuration.");
    if (problem.cutsNote) parts.push(problem.cutsNote);
    if (message) parts.push(message);
    return parts.join(" ");
  };

  const refreshTile = (problemId: string, focusBond?: number) => {
    const view = tiles.get(problemId);
    const problem = state.problems[problemId];
    if (!view || !problem) return;
    view.root.classList.toggle("b-tile-refused", !!problem.refusal);
    renderStructure(view, problem, focusBond);
    view.status.textContent = statusText(problem, view.message);
  };

  const tapBond = (problemId: string, bond: number) => {
    const problem = state.problems[problemId];
    const view = tiles.get(problemId);
    if (!problem?.smiles || !view) return;
    const result = toggleCut(problem.smiles, problem.cuts, bond);
    if (!result.ok) {
      view.message = result.reason;
      view.status.textContent = statusText(problem, view.message);
      return;
    }
    view.message = undefined;
    state = updateProblem(state, problemId, { cuts: result.cuts, cutsSmiles: problem.smiles, cutsNote: undefined });
    refreshTile(problemId, bond);
    scheduleSave();
  };

  const createTile = (problem: Problem): TileView => {
    const tile = doc.createElement("article");
    tile.className = "b-tile";
    tile.dataset.problemId = problem.id;
    tile.innerHTML = `
      <div class="b-tile-head">
        <button type="button" class="b-grip" aria-label="Drag to move this problem" title="Drag to move (on a phone, press and hold)">
          <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="9" cy="6" r="1.6"/><circle cx="15" cy="6" r="1.6"/><circle cx="9" cy="12" r="1.6"/><circle cx="15" cy="12" r="1.6"/><circle cx="9" cy="18" r="1.6"/><circle cx="15" cy="18" r="1.6"/></svg>
        </button>
        <span class="b-tile-number"></span>
        <span class="b-tile-moves">
          <button type="button" class="b-move b-up" aria-label="Move up">↑</button>
          <button type="button" class="b-move b-down" aria-label="Move down">↓</button>
          <select class="b-level-select" aria-label="Move to level"></select>
        </span>
      </div>
      <div class="b-structure-host"></div>
      <p class="b-tile-status" aria-live="polite"></p>
      <ul class="b-tile-issues"></ul>
      <div class="b-fields">
        <label>Name <input type="text" class="b-name" maxlength="120" autocomplete="off" /></label>
        <label>Hint <input type="text" class="b-hint" maxlength="200" autocomplete="off" placeholder="Shown instead of the name. Leave empty to show the name" /></label>
        <label>Time limit (seconds) <input type="text" class="b-time" inputmode="decimal" autocomplete="off" /></label>
      </div>`;
    const view: TileView = {
      root: tile,
      structure: element(tile, ".b-structure-host"),
      status: element(tile, ".b-tile-status"),
      issues: element(tile, ".b-tile-issues"),
      name: element(tile, ".b-name"),
      hint: element(tile, ".b-hint"),
      time: element(tile, ".b-time"),
      up: element(tile, ".b-up"),
      down: element(tile, ".b-down"),
      levelSelect: element(tile, ".b-level-select"),
      fields: element(tile, ".b-fields")
    };
    view.name.value = problem.name;
    view.hint.value = problem.hint;
    view.time.value = problem.timeLimit;
    const id = problem.id;
    view.name.addEventListener("input", () => {
      nameRequests.delete(id);
      state = updateProblem(state, id, { name: view.name.value, nameEdited: true });
      scheduleSave();
    });
    view.hint.addEventListener("input", () => {
      state = updateProblem(state, id, { hint: view.hint.value });
      scheduleSave();
    });
    view.time.addEventListener("input", () => {
      state = updateProblem(state, id, { timeLimit: view.time.value });
      view.time.setAttribute("aria-invalid", String(parseTimeLimit(view.time.value) === undefined));
      scheduleSave();
    });
    view.up.addEventListener("click", () => moveBy(id, -1));
    view.down.addEventListener("click", () => moveBy(id, 1));
    view.levelSelect.addEventListener("change", () => {
      const level = Number(view.levelSelect.value);
      if (!Number.isInteger(level)) return;
      state = moveProblem(state, id, level, state.levels[level]!.problemIds.length);
      layoutLevels();
      view.levelSelect.focus();
      scheduleSave();
    });
    view.structure.addEventListener("click", event => {
      const hit = (event.target as Element).closest?.("[data-bond]");
      if (hit) tapBond(id, Number(hit.getAttribute("data-bond")));
    });
    view.structure.addEventListener("keydown", event => {
      const hit = (event.target as Element).closest?.("[data-bond]");
      if (!hit || (event.key !== "Enter" && event.key !== " ")) return;
      event.preventDefault();
      tapBond(id, Number(hit.getAttribute("data-bond")));
    });
    tiles.set(id, view);
    refreshTile(id);
    return view;
  };

  const moveBy = (problemId: string, stepBy: -1 | 1) => {
    state = stepProblem(state, problemId, stepBy);
    layoutLevels();
    const view = tiles.get(problemId);
    const button = stepBy === -1 ? view?.up : view?.down;
    (button && !button.disabled ? button : stepBy === -1 ? view?.down : view?.up)?.focus();
    scheduleSave();
  };

  interface LevelView { root: HTMLElement; list: HTMLElement; title: HTMLInputElement; remove: HTMLButtonElement; heading: HTMLElement }
  const levelViews = new Map<string, LevelView>();

  const createLevel = (levelId: string): LevelView => {
    const section = doc.createElement("section");
    section.className = "b-level";
    section.dataset.levelId = levelId;
    section.innerHTML = `
      <div class="b-level-head">
        <label class="b-level-title"><span class="b-level-label"></span> <input type="text" maxlength="80" autocomplete="off" /></label>
        <button type="button" class="b-button b-quiet b-remove-level">Remove level</button>
      </div>
      <div class="b-level-list"></div>`;
    const view: LevelView = {
      root: section,
      list: element(section, ".b-level-list"),
      title: element(section, ".b-level-title input"),
      remove: element(section, ".b-remove-level"),
      heading: element(section, ".b-level-label")
    };
    view.title.addEventListener("input", () => {
      state = retitleLevel(state, levelId, view.title.value);
      scheduleSave();
      refreshLevelSelects();
    });
    view.remove.addEventListener("click", () => {
      state = removeLevel(state, levelId);
      layoutLevels();
      scheduleSave();
      root.querySelector<HTMLElement>("#b-add-level")?.focus();
    });
    levelViews.set(levelId, view);
    return view;
  };

  const refreshLevelSelects = () => {
    for (const [problemId, view] of tiles) {
      const at = state.levels.findIndex(level => level.problemIds.includes(problemId));
      view.levelSelect.replaceChildren(...state.levels.map((level, index) => {
        const option = doc.createElement("option");
        option.value = String(index);
        option.textContent = `${index + 1}. ${level.title.trim() || `Level ${index + 1}`}`;
        option.selected = index === at;
        return option;
      }));
    }
  };

  /** Put every level and tile in place (reusing the elements, so typing and focus survive). */
  const layoutLevels = () => {
    const keep = new Set(state.levels.map(level => level.id));
    for (const [id, view] of levelViews) if (!keep.has(id)) { view.root.remove(); levelViews.delete(id); }
    for (const [id, view] of tiles) if (!state.problems[id]) { view.root.remove(); tiles.delete(id); }
    let number = 0;
    state.levels.forEach((level, index) => {
      const view = levelViews.get(level.id) ?? createLevel(level.id);
      if (levelsHost.children[index] !== view.root) levelsHost.insertBefore(view.root, levelsHost.children[index] ?? null);
      view.heading.textContent = `Level ${index + 1}`;
      if (view.title.value !== level.title) view.title.value = level.title;
      view.remove.hidden = level.problemIds.length > 0 || state.levels.length === 1;
      view.list.classList.toggle("b-level-empty", level.problemIds.length === 0);
      view.list.dataset.emptyText = "No problems in this level yet: move some here.";
      level.problemIds.forEach((problemId, position) => {
        const tile = tiles.get(problemId) ?? createTile(state.problems[problemId]!);
        if (view.list.children[position] !== tile.root) view.list.insertBefore(tile.root, view.list.children[position] ?? null);
        tile.root.querySelector(".b-tile-number")!.textContent = `Problem ${++number}`;
        tile.up.disabled = !canStep(state, problemId, -1);
        tile.down.disabled = !canStep(state, problemId, 1);
      });
    });
    refreshLevelSelects();
    const total = Object.keys(state.problems).length;
    countLabel.textContent = `${total} problem${total === 1 ? "" : "s"} (the builder takes at most ${MAX_BUILDER_PROBLEMS})`;
    countLabel.classList.toggle("b-over", total > MAX_BUILDER_PROBLEMS);
  };

  const drag = new DraggableLevels(levelsHost, {
    move(problemId, level, index) {
      state = moveProblem(state, problemId, level, index);
      layoutLevels();
      scheduleSave();
    }
  });
  cleanup.push(() => drag.dispose());

  const showStep = (next: 1 | 2) => {
    step = next;
    // Step 1 is moved out of sight rather than hidden, so the editor keeps its size and view while Step 2 shows.
    step1.classList.toggle("b-away", next !== 1);
    step1.toggleAttribute("inert", next !== 1);
    step1.setAttribute("aria-hidden", String(next !== 1));
    step2.hidden = next !== 2;
    $("b-step1-tab").toggleAttribute("aria-current", next === 1);
    $("b-step2-tab").toggleAttribute("aria-current", next === 2);
    if (next === 1) $("b-step1-tab").setAttribute("aria-current", "step");
    else $("b-step2-tab").setAttribute("aria-current", "step");
    surface?.setActive(next === 1);
  };

  /** Read the canvas into problems (Next, or a restored Step 2). */
  const readProblems = (document: ChemDraftDocument) => {
    const reads = readBuilderCanvas(document);
    const result = reconcile(state, reads);
    state = result.state;
    doneReport.replaceChildren();
    for (const view of tiles.values()) view.issues.replaceChildren();
    for (const id of Object.keys(state.problems)) {
      const view = tiles.get(id);
      if (view) {
        const problem = state.problems[id]!;
        view.message = undefined;
        if (view.name.value !== problem.name) view.name.value = problem.name;
        refreshTile(id);
      }
    }
    layoutLevels();
    for (const id of result.needsName) requestName(id);
    return reads.length;
  };

  nextButton.addEventListener("click", () => {
    if (reading) return;
    void track((async () => {
      reading = true;
      updateStep1();
      nextReason.textContent = "Reading the molecules…";
      // A label still being typed on the canvas is committed when it loses focus; wait for the editor to publish it.
      const active = doc.activeElement as HTMLElement | null;
      if (active && active !== doc.body) active.blur();
      await nextFrame(win);
      await nextFrame(win);
      try {
        const document = surface?.document;
        if (!document || readCount(document) === 0) return;
        readProblems(document);
        showStep(2);
        scheduleSave();
        $("b-step2-title").scrollIntoView?.({ block: "start" });
        $<HTMLButtonElement>("b-back").focus();
      } finally {
        reading = false;
        updateStep1();
      }
    })());
  });

  $("b-back").addEventListener("click", () => {
    showStep(1);
    scheduleSave();
    nextButton.focus();
  });

  $("b-add-level").addEventListener("click", () => {
    state = addLevel(state);
    layoutLevels();
    scheduleSave();
    levelViews.get(state.levels[state.levels.length - 1]!.id)?.title.focus();
  });

  // ---------------------------------------------------------------------------------------------------------
  // Done

  const showIssues = (issues: readonly BuilderSetIssue[]) => {
    doneReport.replaceChildren();
    for (const view of tiles.values()) view.issues.replaceChildren();
    const heading = doc.createElement("p");
    heading.className = "b-report-heading b-refused";
    heading.textContent = "Not downloaded yet. Fix these first:";
    const list = doc.createElement("ul");
    for (const issue of issues) {
      const item = doc.createElement("li");
      item.textContent = issue.message;
      list.append(item);
      if (issue.level !== undefined && issue.problem !== undefined) {
        const problemId = state.levels[issue.level]?.problemIds[issue.problem];
        const view = problemId ? tiles.get(problemId) : undefined;
        if (view) {
          const tileItem = doc.createElement("li");
          tileItem.textContent = issue.message;
          view.issues.append(tileItem);
        }
      }
    }
    doneReport.append(heading, list);
  };

  $("b-done").addEventListener("click", () => {
    const { set, issues } = builderSetOf(state);
    if (issues.length > 0) {
      // The set's other issues too, except for refused problems (they have no target to check yet).
      const refused = new Set<string>();
      state.levels.forEach((level, levelIndex) => level.problemIds.forEach((id, problemIndex) => {
        if (!state.problems[id]?.smiles) refused.add(`${levelIndex}:${problemIndex}`);
      }));
      const more = builderSetIssues(set).filter(issue => !refused.has(`${issue.level}:${issue.problem}`) &&
        !issues.some(known => known.message === issue.message));
      showIssues([...issues, ...more]);
      return;
    }
    const check = checkBuilderSet(set);
    if (!check.ok) {
      showIssues(check.issues);
      return;
    }
    deps.download(check.text, "structures.js");
    doneReport.replaceChildren();
    for (const view of tiles.values()) view.issues.replaceChildren();
    const heading = doc.createElement("p");
    heading.className = "b-report-heading b-ok";
    const problems = set.levels.reduce((sum, level) => sum + level.problems.length, 0);
    heading.textContent = `structures.js is downloaded: ${set.levels.length} level${set.levels.length === 1 ? "" : "s"}, ${problems} problem${problems === 1 ? "" : "s"}. The game reads it with no notices.`;
    const how = doc.createElement("ul");
    for (const line of DONE_HOW_TO) {
      const item = doc.createElement("li");
      item.textContent = line;
      how.append(item);
    }
    const again = doc.createElement("button");
    again.type = "button";
    again.className = "b-button";
    again.textContent = "Download again";
    again.addEventListener("click", () => deps.download(check.text, "structures.js"));
    doneReport.append(heading, how, again);
  });


  // ---------------------------------------------------------------------------------------------------------
  // Start over

  $("b-start-over").addEventListener("click", () => {
    if (!deps.confirm(START_OVER_QUESTION)) return;
    clearDraft(deps.storage);
    state = emptyState();
    for (const view of tiles.values()) view.root.remove();
    tiles.clear();
    for (const view of levelViews.values()) view.root.remove();
    levelViews.clear();
    importReport.replaceChildren();
    doneReport.replaceChildren();
    pasteBox.value = "";
    setNotice("draft-read", undefined);
    surface?.newProblem();
    lastDocument = surface?.document;
    showStep(1);
    updateStep1();
    scheduleSave();
  });

  // ---------------------------------------------------------------------------------------------------------
  // Restore

  if (restored) {
    state = { levels: restored.levels.map(level => ({ ...level, problemIds: [...level.problemIds] })), problems: {}, nextId: restored.nextId };
    // The problems' edits come back through a reading of the saved canvas (nothing derived is trusted).
    const placeholders = Object.fromEntries(restored.problems.map(edits => [edits.id, { ...edits, read: { status: "refused" as const, objectId: edits.objectId, reason: "" } }]));
    state.problems = placeholders;
    if (!restored.document) state = { ...state, problems: {}, levels: state.levels.map(level => ({ ...level, problemIds: [] })) };
    // Step 2 is read now; a Step 1 draft keeps the edits until Next reads the canvas.
    else if (restored.step === 2) readProblems(restored.document);
    if (restored.step === 2 && Object.keys(state.problems).length > 0) showStep(2);
    setNotice("draft-read", "Your saved draft is back.");
  }
  updateStep1();

  return {
    ready,
    get state() { return state; },
    get step() { return step; },
    async settle() {
      while (pending.size) await Promise.allSettled([...pending]);
      if (saveTimer !== undefined) {
        clearTimeout(saveTimer);
        saveNow();
      }
    },
    dispose() {
      disposed = true;
      for (const remove of cleanup.splice(0)) remove();
      surface?.dispose();
      root.replaceChildren();
    }
  };
}
