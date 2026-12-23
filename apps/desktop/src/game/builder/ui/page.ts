/**
 * The Problem Setter page (/builder/): Step 1, the canvas (ChemDraft's editor, the game's surface) with a small
 * toolbar, a paste box and an upload; Step 2, the problems by level, each a tile whose bonds are tapped to cut
 * and whose atoms choose Start here (with an enlarged view for small screens); Done, which writes structures.js, has the game's own reader parse
 * that exact text, and downloads it only when the game would read it with no notices.
 *
 * Everything the page needs from outside (the editor, the checks, the name lookup, storage, SMILES paste, the
 * download) is injected, so the page runs in tests on a stand-in canvas.
 *
 * - Step 2 is built from one verified snapshot of the canvas. Next waits for every import under way and for the
 *   editor to publish each append, switches the editor off (setActive(false): no shortcut, paste or click can
 *   change the canvas behind the tiles), counts the molecules (more than 60 are refused before anything is read),
 *   and reads the snapshot (core readCanvas: a bracket anywhere refuses the canvas whole).
 * - Every chemistry check runs off the UI thread (core/checksClient.ts): default cuts, saved cuts, taps and Done,
 *   each within its budget. A tile says "Checking…" until its answer is in, and Done waits for every tile. A
 *   check of saved cuts that runs out of time or cannot run is no verdict: the tutor's cuts stay, the tile says
 *   "Not checked yet" with Retry, and Done stays unavailable; only a real refusal falls back to the defaults.
 * - Paste: the editor has no paste of its own here (windowPaste: false). The page takes a paste only while the
 *   canvas or the paste box has focus, so the name, hint and other text boxes keep their native paste.
 * - Drafts: a saved drawing the editor refuses to reopen unchanged (DraftRestoreRefused) is cleared with one
 *   line; a saved Step 2 is rebuilt from the document the editor published. A save still waiting is flushed on
 *   pagehide and when the page is hidden. A tab with no canvas (loading, retrying or failed) writes no draft. A
 *   tab writes or removes only its own draft (draft.ts, draftStore), and until the page has settled only an edit
 *   is written, so an idle tab never puts its draft over another tab's newer one.
 * - A canvas code file that will not load (chunkReload.ts) is tried twice more, unless Start over or dispose comes
 *   first. A canvas still missing says so, with a Reload button; the page never reloads itself. Only a file that
 *   would not load is blamed on the connection; any other failure says the canvas did not start.
 */
import type { ChemDraftDocument } from "@chemdraft/chem-core";
import { DRAFT_RESTORE_REFUSED, markToolForKey, type DrawTool, type EditorSurface } from "../../mark/drawSurface";
import { createBuilderChecks, SET_TILE, type BuilderChecks } from "../core/checksClient";
import { fragmentsForCuts, fragmentsStartingAtAtom, TOO_MANY_WAYS, type BuilderFragments } from "../core/cuts";
import {
  FOREIGN_PASTE, importPastedPng, importPastedText, importStructureFile, MAX_IMPORT_BYTES, TOO_LARGE, type ImportResult, type SmilesPasteDeps
} from "../core/importStructures";
import type { NameLookup } from "../core/nameLookup";
import { countCanvasMolecules, readCanvas, TOO_MANY_MOLECULES, type BuilderMolecule } from "../core/readMolecule";
import { limitName, MAX_PROBLEM_NAME_LENGTH } from "../core/limits";
import { MAX_BUILDER_PROBLEMS, type BuilderSetIssue } from "../core/writeStructuresFile";
import { appendSourceWithMarks, importSourceDocument, notesWithCarriedMarks } from "./appendSource";
import { isChunkLoadError, loadStylesheet, loadWithRetry, type ChunkRetryOptions } from "./chunkReload";
import { DraggableLevels } from "./drag";
import { depictTargetSmiles, drawTile, zoomScale, ZOOM_HIT_INSET } from "./depiction";
import { draftOfState, draftStore, loadDraft, type Draft } from "./draft";
import { BUILDER_BODY_HTML, BUILDER_PAGE_TITLE } from "./markup";
import { installBuilderScrollIndicators } from "./scrollIndicator";
import {
  addLevel, ADJUSTED_NOTE, builderSetOf, canStep, emptyState, moveProblem, parseTimeLimit, problemEdits, reconcile, removeLevel, removeStereo,
  retitleLevel, SAVED_CUTS_NOTE, stepProblem, updateProblem, type BuilderState, type Problem
} from "./state";

/** The editor surface as the Problem Setter uses it: the game's surface, plus redo. */
export interface BuilderSurface extends EditorSurface {
  redo(): void;
}

export interface BuilderDeps {
  /**
   * Fetch the canvas's code, before createSurface: only this is tried again when a file will not load. It should
   * settle only when all of its imports have (chunkReload.ts).
   */
  loadSurface?(): Promise<unknown>;
  /**
   * Mount ChemDraft's editor on `host`, opening `initialDocument` when there is one (a restored draft). Throws an
   * Error named DRAFT_RESTORE_REFUSED ("DraftRestoreRefused", mark/drawSurface.ts) when the editor cannot reopen that drawing unchanged.
   */
  createSurface(host: HTMLElement, initialDocument: ChemDraftDocument | undefined): Promise<BuilderSurface>;
  nameLookup: NameLookup;
  /** localStorage, or undefined when the browser denies it. */
  storage: Storage | undefined;
  /** SMILES paste (appSmilesPasteDeps: OpenChemLib, which runs under the site's script policy), loaded on first use. */
  smilesPasteDeps(): Promise<SmilesPasteDeps>;
  /** Save `text` as a file. */
  download(text: string, fileName: string): void;
  /** Ask the tutor to confirm (Start over). */
  confirm(message: string): boolean;
  /** The chemistry checks (default: createBuilderChecks(), a module worker; the page disposes the ones it made). */
  checks?: BuilderChecks;
  /** Draft saves are delayed by this many ms (0 in tests). */
  saveDelayMs?: number;
  /** How long Next waits for the editor to publish an append, ms. */
  commitWaitMs?: number;
  /** The retry's wait and stylesheet request, where they differ from the page's own (tests). */
  loadRetry?: Partial<Pick<ChunkRetryOptions, "delay" | "loadStylesheet">>;
  /** The Reload button (default: location.reload()). */
  reload?(): void;
}

export const DONE_HOW_TO = [
  "To play it: open NMR Match, press the folder button (Load structures.js) and choose this file.",
  "On your own hosted copy of the game, save it as structures.js beside the game's index.html instead.",
  "A downloaded file beside this Problem Setter page does nothing."
];
export const START_OVER_QUESTION = "Start over? This deletes the canvas, every problem and its edits.";
export const NO_MOLECULES = "Add a molecule to the canvas first.";
export const EDITOR_LOADING = "The drawing canvas is still loading.";
/** A file of the canvas's code that would not load (chunkReload.ts). */
export const EDITOR_FAILED = "The drawing canvas could not be loaded. Check the connection and reload the page.";
/** Any other failure of the canvas: its code loaded, so the connection is not to blame. */
export const EDITOR_BROKEN = "The drawing canvas did not start. Reload the page, or try an up-to-date browser.";
export const NOT_FOCUSED_PASTE = "Click the canvas or the paste box first, then paste.";
export const DRAFT_RESTORE_REFUSED_NOTICE = "Your saved drawing could not be reopened unchanged, so it was cleared.";
export const DRAFT_BACK = "Your saved draft is back.";
export const READING = "Reading the molecules…";
export const READING_BUSY = "The molecules are being read; add more after Back.";
export const COMMIT_PENDING = "The canvas is still adding your last import. Try Next again in a moment.";
export const CHECKING = "Checking…";
export const TAP_WAIT = "Still checking this molecule: tap again in a moment.";
export const DONE_WAITS = "Done is available once every problem has been checked.";
/** On a tile whose saved cuts could not be checked (out of time, or the check could not run): the cuts are kept. */
export const NOT_CHECKED = "Not checked yet: the check of these cuts did not finish. Your cuts are kept; press Retry.";
export const DONE_NOT_CHECKED = "Done is available once every problem has been checked: press Retry on each tile marked Not checked yet.";
export const DONE_RESTORING = "Reopening your saved problems…";
export const DONE_CHECKING_SET = "Checking the set…";
export const SET_CHANGED = "The set changed while it was being checked, so nothing was downloaded. Press Done again.";
/** Replaces Done's report once the set has changed since the file it offers was made. */
export const DONE_STALE = "The set changed after structures.js was made. Press Done for a new file.";
const COMMIT_WAIT_MS = 5000;

export interface BuilderPage {
  /** Resolves once the editor has loaded (or failed to). */
  readonly ready: Promise<void>;
  readonly state: BuilderState;
  readonly step: 1 | 2;
  /** Pending work (reads, imports, checks, saves) finished: for tests. */
  settle(): Promise<void>;
  dispose(): void;
}

const nextFrame = (win: Window) => new Promise<void>(resolve => {
  if (typeof win.requestAnimationFrame === "function") win.requestAnimationFrame(() => setTimeout(resolve, 0));
  else setTimeout(resolve, 0);
});

function element<T extends HTMLElement>(root: ParentNode, selector: string): T {
  const found = root.querySelector<T>(selector);
  if (!found) throw new Error(`The Problem Setter page is missing ${selector}.`);
  return found;
}

/** The pieces line under a tile: how many cards, and which comes first. */
export function piecesText(fragments: BuilderFragments): string {
  const count = fragments.templates.length;
  const cuts = fragments.cuts.length;
  if (count === 1) {
    if (cuts === 0) return "1 card: the whole molecule (no Start here).";
    return `1 card: ${cuts === 1 ? "the ring opened at one bond" : `its rings opened at ${cuts} bonds`} (no Start here).`;
  }
  return `${count} cards; Start here: ${fragments.templates[0]!.smiles.replaceAll("[Xe]", "*")}`;
}

/** A canvas snapshot read for Step 2: the molecules, or why the canvas is refused (count first, then readCanvas). */
export function readSnapshot(document: ChemDraftDocument): { status: "read"; molecules: BuilderMolecule[] } | { status: "refused"; reason: string } {
  const count = countCanvasMolecules(document);
  if (count === 0) return { status: "refused", reason: NO_MOLECULES };
  if (count > MAX_BUILDER_PROBLEMS) return { status: "refused", reason: TOO_MANY_MOLECULES(count) };
  const reading = readCanvas(document);
  if (reading.status === "refused") return { status: "refused", reason: reading.detail ? `${reading.reason} (Found: ${reading.detail}.)` : reading.reason };
  return reading;
}

const isDraftRestoreRefused = (error: unknown) => typeof error === "object" && error !== null && (error as { name?: unknown }).name === DRAFT_RESTORE_REFUSED;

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
  const readRefusal = $("b-read-refusal");
  const nextButton = $<HTMLButtonElement>("b-next");
  const nextReason = $("b-next-reason");
  const levelsHost = $("b-levels");
  const doneButton = $<HTMLButtonElement>("b-done");
  const doneReason = $("b-done-reason");
  const doneReport = $("b-done-report");
  const countLabel = $("b-count");
  const zoom = $("b-zoom");
  const zoomView = $("b-zoom-view");
  const zoomStatus = $("b-zoom-status");
  const zoomTitle = $("b-zoom-title");
  const zoomCard = element<HTMLElement>(zoom, ".b-zoom-card");

  const ownChecks = !deps.checks;
  const checks = deps.checks ?? createBuilderChecks();

  let state: BuilderState = emptyState();
  let step: 1 | 2 = 1;
  let surface: BuilderSurface | undefined;
  /** Why the canvas failed for good (EDITOR_FAILED or EDITOR_BROKEN); undefined while it loads or once it is up. */
  let canvasFailure: string | undefined;
  let disposed = false;
  /** Bumped by Start over: imports and reads begun before it are dropped. */
  let generation = 0;
  /** Bumped by every edit: Done downloads only a set that did not change while it was checked. */
  let editVersion = 0;
  /** Done's set check is under way. */
  let doneRunning = false;
  /** The problem shown in the enlarged cut view, and what opened it. */
  let zoomProblem: string | undefined;
  let zoomOpener: HTMLElement | undefined;
  const pending = new Set<Promise<unknown>>();
  const track = <T>(promise: Promise<T>) => {
    pending.add(promise);
    void promise.finally(() => pending.delete(promise)).catch(() => undefined);
    return promise;
  };
  const cleanup: (() => void)[] = [];
  const listen = (target: Window | Document | HTMLElement, type: string, handler: (event: never) => void, options?: AddEventListenerOptions | boolean) => {
    target.addEventListener(type, handler as EventListener, options);
    cleanup.push(() => target.removeEventListener(type, handler as EventListener, options));
  };

  // Scroll indicators that stay in sight where the browser overlays its scrollbars (scrollIndicator.ts).
  const scrollIndicators = installBuilderScrollIndicators({ root, editorHost, canvasLayer: step1, zoomView, zoomLayer: zoomCard });
  cleanup.push(() => scrollIndicators.dispose());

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
  const setReadRefusal = (text: string | undefined) => {
    readRefusal.textContent = text ?? "";
    readRefusal.hidden = !text;
  };

  // ---------------------------------------------------------------------------------------------------------
  // Draft

  let restored: Draft | undefined;
  const loaded = loadDraft(deps.storage);
  if (loaded.status === "loaded") restored = loaded.draft;
  else if (loaded.status === "corrupt") setNotice("draft-read", loaded.notice);
  else if (loaded.status === "denied") setNotice("storage", loaded.notice);
  const store = draftStore(deps.storage, loaded.status === "loaded" ? loaded.text : null);
  /**
   * The name typed after each pasted SMILES, by the canvas molecule object it became (the editor never reissues an
   * object id): Next makes it the problem's name (reconcile). Saved in the draft; emptied by Start over.
   */
  const typedNames = new Map<string, string>((restored?.typedNames ?? []).map(entry => [entry.objectId, entry.name]));
  /** A saved Step 2 waits for the editor's published document before its tiles are built; Done waits too. */
  let restorePending = restored?.step === 2 && !!restored.document;

  /** The success report of the last Done, and the set its file was made from (as JSON). */
  let doneShown: { report: HTMLElement; set: string } | undefined;
  /** An edit after a successful Done: its report (and Download again) would offer a file of the set before the edit. */
  const staleDone = () => {
    if (!doneShown?.report.isConnected || JSON.stringify(builderSetOf(state).set) === doneShown.set) return;
    doneShown = undefined;
    const line = doc.createElement("p");
    line.className = "b-report-heading b-refused";
    line.textContent = DONE_STALE;
    doneReport.replaceChildren(line);
  };

  let saveTimer: ReturnType<typeof setTimeout> | undefined;
  let lastDocument: ChemDraftDocument | undefined = restored?.document;
  /** Start over came before the canvas was ready: it is cleared as soon as it is, and saved as empty until then. */
  let clearOnReady = false;
  /** The tutor has edited since the page opened. */
  let edited = false;
  /**
   * The canvas is up with a document, a restored Step 2 is rebuilt, and every check and name lookup has answered.
   * Until then only an edit is written: what the page changes by itself is no reason to write.
   */
  let settled = false;
  const pageDraft = (): Draft => {
    const problems = Object.values(state.problems).map(problemEdits);
    // A saved Step 2 whose canvas never came up to rebuild it is still a Step 2 draft: a reload rebuilds it.
    const unbuilt = restored?.step === 2 && !!lastDocument && !surface?.ready;
    const document = clearOnReady ? undefined : surface?.document ?? lastDocument;
    return draftOfState(restorePending || unbuilt ? 2 : step, document, state, problems, typedNames);
  };
  const saveNow = () => {
    if (saveTimer !== undefined) clearTimeout(saveTimer);
    saveTimer = undefined;
    // No canvas (loading, retrying or failed), nothing to edit: a write could only put this tab's old draft over
    // another tab's newer one.
    if (disposed || !surface || (!settled && !edited)) return;
    setNotice("storage", store.save(pageDraft()));
  };
  /** Settle the page once it can be: with no edit yet, the draft it settled to is this tab's own, and not written. */
  const settle = () => {
    if (settled || disposed || !surface?.ready || !surface.document || clearOnReady || restorePending) return;
    if (nameRequests.size > 0 || Object.values(state.problems).some(problem => problem.checking)) return;
    settled = true;
    if (!edited) store.settle(pageDraft());
  };
  /**
   * Save soon. `edit` false: a change the page made by itself (a check's answer, a name looked up, the editor's
   * first document), which is written only once the page has settled.
   */
  const scheduleSave = (edit = true) => {
    if (disposed) return;
    if (edit) edited = true;
    editVersion++;
    staleDone();
    if (saveTimer !== undefined) clearTimeout(saveTimer);
    saveTimer = setTimeout(saveNow, deps.saveDelayMs ?? 400);
    settle();
  };
  cleanup.push(() => { if (saveTimer !== undefined) clearTimeout(saveTimer); });
  // A reload, a closed tab or a phone switching apps must not lose the last edit. Only an edit still waiting is
  // written: an idle tab has nothing to flush, and must not put its draft over another tab's newer one.
  listen(win, "pagehide", () => { if (saveTimer !== undefined) saveNow(); });
  listen(doc, "visibilitychange", () => { if (doc.visibilityState === "hidden" && saveTimer !== undefined) saveNow(); });

  // ---------------------------------------------------------------------------------------------------------
  // Step 1: the canvas

  const toolButtons = [...toolbar.querySelectorAll<HTMLButtonElement>("[data-builder-tool]")];
  const undoButton = $<HTMLButtonElement>("b-undo");
  const redoButton = $<HTMLButtonElement>("b-redo");
  let reading = false;
  /** The editor is switched off for a read: nothing is appended. */
  let frozen = false;
  const updateStep1 = () => {
    const ready = !!surface?.ready;
    for (const button of [...toolButtons, undoButton, redoButton]) button.disabled = !ready || reading;
    const tool = surface?.tool;
    for (const button of toolButtons) button.setAttribute("aria-pressed", String(ready && button.dataset.builderTool === tool));
    const document = surface?.document;
    const count = document ? countCanvasMolecules(document) : 0;
    const reason = canvasFailure ?? (!ready ? EDITOR_LOADING : reading ? READING : count === 0 ? NO_MOLECULES : "");
    nextButton.disabled = reason !== "" || restorePending;
    nextReason.textContent = restorePending && reason === "" ? DONE_RESTORING : reason;
  };

  for (const button of toolButtons) {
    button.addEventListener("click", () => {
      if (surface?.ready && !reading) surface.selectTool(button.dataset.builderTool as DrawTool);
      updateStep1();
    });
  }
  undoButton.addEventListener("click", () => { if (!reading) surface?.undo(); });
  redoButton.addEventListener("click", () => { if (!reading) surface?.redo(); });
  // Mark's tool keys (1, 2, 3, E) while drawing, as in the game's Draw mode.
  listen(win, "keydown", (event: KeyboardEvent) => {
    if (step !== 1 || reading || !surface?.ready) return;
    const tool = markToolForKey(event);
    if (!tool) return;
    event.preventDefault();
    surface.selectTool(tool);
  });

  // Paste is taken while the canvas (or the paste box) is the place the tutor is working in.
  let canvasEngaged = false;
  listen(doc, "pointerdown", (event: PointerEvent) => { canvasEngaged = editorHost.contains(event.target as Node); }, true);
  listen(doc, "focusin", (event: FocusEvent) => { canvasEngaged = editorHost.contains(event.target as Node); }, true);

  type Report = { label: string; result: ImportResult; appended?: string };
  const showImport = (results: Report[]) => {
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

  // Each append the editor accepted, until the editor has published a document holding it (Next waits for these).
  const commitWaits = new Set<{ promise: Promise<boolean>; finish(committed: boolean): void }>();
  const waitForCommit = (live: BuilderSurface, ids: readonly string[]) => {
    const published = () => {
      const document = live.document;
      if (!document) return false;
      const present = new Set(document.pages.flatMap(page => page.objects.map(object => object.id)));
      return ids.every(id => present.has(id));
    };
    if (published()) return;
    let finish!: (committed: boolean) => void;
    const promise = new Promise<boolean>(resolve => { finish = resolve; });
    const wait = { promise, finish };
    commitWaits.add(wait);
    const stop = live.subscribe(() => { if (published()) wait.finish(true); });
    const timer = setTimeout(() => wait.finish(false), deps.commitWaitMs ?? COMMIT_WAIT_MS);
    void track(promise.then(committed => {
      stop();
      clearTimeout(timer);
      commitWaits.delete(wait);
      return committed;
    }));
  };

  /** Put an import's molecules on the canvas as one undo step; why not, when it could not. */
  const append = (result: ImportResult, undoLabel: string, source: ChemDraftDocument | undefined): string | undefined => {
    if (result.molecules.length === 0) return undefined;
    const live = surface;
    if (!live?.ready) return canvasFailure ?? EDITOR_LOADING;
    if (frozen || step !== 1) return READING_BUSY;
    // One page per molecule, with the charge and radical marks that belong to it: the editor places each page as
    // its own block, clear of the rest, so molecules that arrive at one spot (every pasted SMILES does) or from
    // several pages of a file never land on each other.
    const prepared = appendSourceWithMarks(result.molecules, source);
    if ("refused" in prepared) return prepared.refused;
    const outcome = live.appendDrawing(prepared.document, undoLabel);
    // The editor's warnings are shown whether it added the molecules or refused them.
    for (const warning of outcome.warnings) result.notes.push(warning);
    if (!outcome.appended) return outcome.reason;
    // A SMILES paste carries no marks: its new objects are its molecules, in order, each with the name typed after it.
    const names = result.names;
    if (names && names.some(name => name !== undefined) && outcome.objectIds.length === result.molecules.length) {
      outcome.objectIds.forEach((id, index) => {
        const name = names[index];
        // As long as the Name field allows, cut as the field cuts a longer paste.
        if (name !== undefined) typedNames.set(id, limitName(name));
      });
      scheduleSave();
    }
    result.notes = notesWithCarriedMarks(result.notes, prepared.marks);
    waitForCommit(live, outcome.objectIds);
    return undefined;
  };

  // Imports under way (Next waits for every one; Start over drops their results).
  const imports = new Set<Promise<unknown>>();
  const runImport = (work: (stillCurrent: () => boolean) => Promise<void>) => {
    if (reading) {
      showImport([{ label: "Import", result: { molecules: [], refused: [], notes: [] }, appended: READING_BUSY }]);
      return;
    }
    const at = generation;
    const promise = track(work(() => at === generation && !disposed));
    imports.add(promise);
    void promise.finally(() => imports.delete(promise)).catch(() => undefined);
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

  const pasteItems = async (data: DataTransfer | null, stillCurrent: () => boolean) => {
    const text = data?.getData("text/plain") ?? "";
    const png = [...(data?.items ?? [])].find(item => item.kind === "file" && item.type === "image/png")?.getAsFile() ?? null;
    let result: ImportResult | undefined;
    let source: ChemDraftDocument | undefined;
    if (text.trim() !== "") {
      result = await importText(text, "The paste");
      if (result.molecules.length) source = importSourceDocument({ text });
    }
    const foreign = result && result.molecules.length === 0 && result.refused.length === 1 && result.refused[0]!.reason === FOREIGN_PASTE;
    if (png && (!result || foreign)) {
      const bytes = png.size > MAX_IMPORT_BYTES ? undefined : new Uint8Array(await png.arrayBuffer());
      const fromPng = bytes ? importPastedPng(bytes) : { molecules: [], refused: [{ item: "The picture", reason: TOO_LARGE }], notes: [] };
      // Another program's text with its picture: the picture has no ChemDraft drawing either, so say the one line.
      if (!(foreign && fromPng.molecules.length === 0)) {
        result = fromPng;
        source = bytes && fromPng.molecules.length ? importSourceDocument({ png: bytes }) : undefined;
      }
    }
    if (!result) result = { molecules: [], refused: [{ item: "The paste", reason: FOREIGN_PASTE }], notes: [] };
    if (!stillCurrent()) return;
    const appended = append(result, "Paste structures", source);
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
    const data = event.clipboardData;
    runImport(stillCurrent => pasteItems(data, stillCurrent));
  }, true);

  $("b-paste-add").addEventListener("click", () => {
    const text = pasteBox.value;
    if (text.trim() === "") {
      showImport([{ label: "Paste", result: { molecules: [], refused: [{ item: "Paste", reason: "Type or paste a SMILES first." }], notes: [] } }]);
      return;
    }
    runImport(async stillCurrent => {
      const result = await importText(text, "The SMILES");
      if (!stillCurrent()) return;
      const source = result.molecules.length ? importSourceDocument({ text }) : undefined;
      const appended = append(result, "Add SMILES", source);
      if (!appended && result.refused.length === 0) pasteBox.value = "";
      showImport([{ label: "SMILES", result, appended }]);
      updateStep1();
    });
  });

  fileInput.addEventListener("change", () => {
    const files = [...(fileInput.files ?? [])];
    fileInput.value = "";
    if (!files.length) return;
    runImport(async stillCurrent => {
      const reports: Report[] = [];
      for (const file of files) {
        let result: ImportResult;
        let source: ChemDraftDocument | undefined;
        if (file.size > MAX_IMPORT_BYTES) {
          result = { molecules: [], refused: [{ item: file.name, reason: TOO_LARGE }], notes: [] };
        } else {
          const bytes = new Uint8Array(await file.arrayBuffer());
          result = importStructureFile(file.name, bytes);
          // The file read again whole, so each molecule brings its charge and radical marks (appendSource.ts).
          if (result.molecules.length) source = importSourceDocument({ file: { name: file.name, bytes } });
        }
        if (!stillCurrent()) return;
        const appended = append(result, `Add ${file.name}`, source);
        reports.push({ label: file.name, result, appended });
      }
      showImport(reports);
      updateStep1();
    });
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
      if (!name || !now || now.nameEdited || now.name !== "" || now.smiles !== smiles) {
        settle();
        return;
      }
      state = updateProblem(state, problemId, { name });
      const input = tiles.get(problemId)?.name;
      if (input && input.value === "") input.value = name;
      scheduleSave(false);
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
    /** A tap's check is under way. */
    tapPending?: boolean;
  }
  const tiles = new Map<string, TileView>();

  // The pieces of a problem's cuts: the checks' answer when it is for these cuts, else drawn from them (cheap).
  const fragmentsCache = new Map<string, { key: string; fragments: BuilderFragments }>();
  const cutsKey = (smiles: string, cuts: readonly number[]) => `${smiles}|${[...cuts].sort((a, b) => a - b).join(",")}`;
  const fragmentsOf = (problem: Problem): BuilderFragments | undefined => {
    if (!problem.smiles) return undefined;
    const key = cutsKey(problem.smiles, problem.cuts);
    const cached = fragmentsCache.get(problem.id);
    if (cached?.key === key) return fragmentsStartingAtAtom(cached.fragments, problem.startAtom);
    try {
      const fragments = fragmentsForCuts(problem.smiles, problem.cuts);
      fragmentsCache.set(problem.id, { key, fragments });
      return fragmentsStartingAtAtom(fragments, problem.startAtom);
    } catch {
      return undefined;
    }
  };
  const remember = (problemId: string, smiles: string, fragments: BuilderFragments) => {
    fragmentsCache.set(problemId, { key: cutsKey(smiles, fragments.cuts), fragments });
  };

  const busy = (problem: Problem | undefined) => !!problem && (!!problem.checking || !!tiles.get(problem.id)?.tapPending);

  /** Retry, on a tile whose saved cuts could not be checked: the same cuts are checked again. */
  const appendRetry = (view: TileView, problem: Problem) => {
    if (!problem.unchecked) return;
    const retry = doc.createElement("button");
    retry.type = "button";
    retry.className = "b-button b-retry";
    retry.textContent = "Retry";
    retry.setAttribute("aria-label", `Retry the check of the cuts of ${problem.name.trim() || "this problem"}`);
    retry.addEventListener("click", () => {
      view.message = undefined;
      runChecks(problem.id);
    });
    view.structure.append(retry);
  };

  const renderStructure = (view: TileView, problem: Problem, focusBond?: number, focusAtom?: number) => {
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
          refreshTile(problem.id);
          runChecks(problem.id);
          const now = state.problems[problem.id]!;
          if (now.smiles && !now.nameEdited && now.name === "") requestName(problem.id);
          scheduleSave();
          tiles.get(problem.id)?.name.focus();
        });
        view.structure.append(button);
      }
      view.fields.hidden = true;
      return;
    }
    view.fields.hidden = false;
    if (problem.checking) {
      const text = doc.createElement("p");
      text.className = "b-checking";
      text.textContent = CHECKING;
      view.structure.append(text);
      return;
    }
    const fragments = fragmentsOf(problem);
    if (!fragments) {
      const text = doc.createElement("p");
      text.className = "b-refusal";
      text.textContent = "Its pieces cannot be made.";
      view.structure.append(text);
      appendRetry(view, problem);
      return;
    }
    const drawing = drawTile(doc, problem.smiles, fragments, problem.name, { startAtom: problem.startAtom });
    view.structure.append(drawing.element);
    const pieces = doc.createElement("p");
    pieces.className = "b-pieces";
    pieces.textContent = piecesText(fragments);
    view.structure.append(pieces);
    if (drawing.editable) {
      const button = doc.createElement("button");
      button.type = "button";
      button.className = "b-button b-quiet b-zoom-open";
      button.textContent = "Zoom";
      button.setAttribute("aria-label", `Zoom: cut the bonds of ${problem.name.trim() || "this problem"} in a larger view`);
      button.addEventListener("click", () => openZoom(problem.id, button));
      view.structure.append(button);
    }
    appendRetry(view, problem);
    if (focusBond !== undefined) view.structure.querySelector<SVGElement>(`[data-bond="${focusBond}"]`)?.focus();
    if (focusAtom !== undefined) view.structure.querySelector<SVGElement>(`[data-atom="${focusAtom}"]`)?.focus();
  };

  const statusText = (problem: Problem, message?: string) => {
    const parts: string[] = [];
    if (busy(problem)) parts.push(CHECKING);
    if (problem.stereoRemoved) parts.push(problem.stereoRemoved === "E/Z" ? "E/Z removed by you: the game plays it with an open double bond." : "Stereo removed by you: the game plays it without its configuration.");
    if (problem.unchecked && !busy(problem)) parts.push(NOT_CHECKED);
    if (problem.cutsNote) parts.push(problem.cutsNote);
    if (problem.startNote) parts.push(problem.startNote);
    if (message) parts.push(message);
    return parts.join(" ");
  };

  const refreshTile = (problemId: string, focusBond?: number, focusAtom?: number) => {
    const view = tiles.get(problemId);
    const problem = state.problems[problemId];
    if (!view || !problem) return;
    view.root.classList.toggle("b-tile-refused", !!problem.refusal);
    view.root.classList.toggle("b-tile-checking", busy(problem));
    renderStructure(view, problem, focusBond, focusAtom);
    view.status.textContent = statusText(problem, view.message);
    if (zoomProblem === problemId) renderZoom(focusBond, focusAtom);
  };

  /** Check a problem's cuts off the UI thread: its saved cuts when they are for this target, else the defaults. */
  const checkToken = new Map<string, number>();
  let checkCounter = 0;
  const runChecks = (problemId: string) => {
    const problem = state.problems[problemId];
    if (!problem?.smiles) return;
    const smiles = problem.smiles;
    const token = ++checkCounter;
    checkToken.set(problemId, token);
    state = updateProblem(state, problemId, { checking: true });
    const view = tiles.get(problemId);
    if (view) view.tapPending = false;
    refreshTile(problemId);
    updateDone();
    const current = () => !disposed && checkToken.get(problemId) === token && state.problems[problemId]?.smiles === smiles;
    const finish = (change: Partial<Problem>) => {
      state = updateProblem(state, problemId, { ...change, checking: false });
      refreshTile(problemId);
      updateDone();
      scheduleSave(false);
    };
    void track((async () => {
      let savedNote: string | undefined;
      if (problem.cutsSmiles === smiles) {
        const reply = await checks.checkCuts(problemId, smiles, problem.cuts);
        if (reply.status === "cancelled" || !current()) return;
        if (reply.status === "ok") {
          remember(problemId, smiles, reply.fragments);
          finish({ cuts: reply.cuts, cutsNote: undefined, unchecked: undefined });
          return;
        }
        if (reply.timedOut || reply.failed) {
          // No verdict on the cuts: the tutor's cuts stay, unchecked, until a retry checks them (Done waits).
          finish({ unchecked: true });
          return;
        }
        savedNote = SAVED_CUTS_NOTE;
      }
      const reply = await checks.defaultCuts(problemId, smiles);
      if (reply.status === "cancelled" || !current()) return;
      if (reply.status === "cuts") {
        remember(problemId, smiles, reply.fragments);
        finish({ cuts: reply.cuts, cutsSmiles: smiles, cutsNote: savedNote ?? (reply.adjusted ? ADJUSTED_NOTE : undefined), unchecked: undefined });
      } else if (reply.reason === TOO_MANY_WAYS) {
        // Too many ways to choose automatically: the tile starts uncut and says to mark the cuts by hand.
        finish({ cuts: [], cutsSmiles: smiles, cutsNote: TOO_MANY_WAYS, unchecked: undefined });
      } else {
        finish({ refusal: reply.reason, smiles: undefined, unchecked: undefined });
      }
    })());
  };

  const tapBond = (problemId: string, bond: number, from: "tile" | "zoom") => {
    const problem = state.problems[problemId];
    const view = tiles.get(problemId);
    if (!problem?.smiles || !view) return;
    if (busy(problem)) {
      view.message = TAP_WAIT;
      view.status.textContent = statusText(problem, view.message);
      if (zoomProblem === problemId) zoomStatus.textContent = view.status.textContent;
      return;
    }
    const smiles = problem.smiles;
    const cuts = [...problem.cuts];
    view.tapPending = true;
    view.message = undefined;
    view.root.classList.add("b-tile-checking");
    view.status.textContent = statusText(problem);
    if (zoomProblem === problemId) zoomStatus.textContent = view.status.textContent;
    updateDone();
    void track((async () => {
      const reply = await checks.toggleCut(problemId, smiles, cuts, bond);
      if (reply.status === "cancelled" || disposed) return;
      view.tapPending = false;
      const now = state.problems[problemId];
      if (!now || now.smiles !== smiles || cutsKey(smiles, now.cuts) !== cutsKey(smiles, cuts)) {
        updateDone();
        return;
      }
      if (reply.status === "refused") {
        view.message = reply.reason;
      } else {
        view.message = undefined;
        remember(problemId, smiles, reply.fragments);
        // The new cuts were checked whole: a tile that was not checked yet is checked now.
        state = updateProblem(state, problemId, { cuts: reply.cuts, cutsSmiles: smiles, cutsNote: undefined, unchecked: undefined });
        scheduleSave();
      }
      refreshTile(problemId, from === "tile" ? bond : undefined);
      if (from === "zoom" && zoomProblem === problemId) focusInZoom(`[data-bond="${bond}"]`);
      updateDone();
    })());
  };

  const tapAtom = (problemId: string, atom: number, from: "tile" | "zoom") => {
    const problem = state.problems[problemId];
    const view = tiles.get(problemId);
    if (!problem?.smiles || !view) return;
    if (busy(problem)) {
      view.message = TAP_WAIT;
      view.status.textContent = statusText(problem, view.message);
      if (zoomProblem === problemId) zoomStatus.textContent = view.status.textContent;
      return;
    }
    view.message = undefined;
    state = updateProblem(state, problemId, { startAtom: atom, startNote: undefined });
    refreshTile(problemId, undefined, from === "tile" ? atom : undefined);
    if (from === "zoom" && zoomProblem === problemId) focusInZoom(`[data-atom="${atom}"]`);
    scheduleSave();
    updateDone();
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
        <label>Name <input type="text" class="b-name" maxlength="${MAX_PROBLEM_NAME_LENGTH}" autocomplete="off" /></label>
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
      state = updateProblem(state, id, { name: view.name.value, nameEdited: true, nameTyped: undefined });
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
      const atom = (event.target as Element).closest?.("[data-atom]");
      if (atom) {
        tapAtom(id, Number(atom.getAttribute("data-atom")), "tile");
        return;
      }
      const bond = (event.target as Element).closest?.("[data-bond]");
      if (bond) tapBond(id, Number(bond.getAttribute("data-bond")), "tile");
    });
    view.structure.addEventListener("keydown", event => {
      if (event.key !== "Enter" && event.key !== " ") return;
      const atom = (event.target as Element).closest?.("[data-atom]");
      const bond = (event.target as Element).closest?.("[data-bond]");
      if (!atom && !bond) return;
      event.preventDefault();
      if (atom) tapAtom(id, Number(atom.getAttribute("data-atom")), "tile");
      else tapBond(id, Number(bond!.getAttribute("data-bond")), "tile");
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
    for (const [id, view] of tiles) {
      if (state.problems[id]) continue;
      view.root.remove();
      tiles.delete(id);
      fragmentsCache.delete(id);
      checks.cancel(id);
      if (zoomProblem === id) closeZoom();
    }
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
    countLabel.textContent = `${total} problem${total === 1 ? "" : "s"} (a set holds at most ${MAX_BUILDER_PROBLEMS})`;
    countLabel.classList.toggle("b-over", total > MAX_BUILDER_PROBLEMS);
    updateDone();
  };

  const drag = new DraggableLevels(levelsHost, {
    move(problemId, level, index) {
      state = moveProblem(state, problemId, level, index);
      layoutLevels();
      scheduleSave();
    }
  });
  cleanup.push(() => drag.dispose());

  // ---------------------------------------------------------------------------------------------------------
  // The enlarged cut view: one molecule, scaled so that no two bonds' tap targets overlap, scrolling as needed.

  /**
   * Where the view was scrolled to over the drawing last shown in it, so that the same problem drawn again (after a
   * tap) keeps its place; emptied when Zoom opens, so it opens at the top left.
   */
  let zoomPlace: { left: number; top: number; width: number; height: number; scale: number; x: number; y: number } | undefined;
  /** The scale of the drawing in the view now, if any. */
  let zoomScaleShown: number | undefined;
  /** Where a drawing in the view starts, in the view's scrolled content. */
  const zoomOrigin = (drawing: Element) => {
    const box = drawing.getBoundingClientRect();
    const frame = zoomView.getBoundingClientRect();
    return { x: box.left - frame.left + zoomView.scrollLeft, y: box.top - frame.top + zoomView.scrollTop };
  };
  /** Focus an atom or bond in Zoom after a tap: the view stays where it is, unless no part of the focus is in sight. */
  const focusInZoom = (selector: string) => {
    const target = zoomView.querySelector<SVGElement>(selector);
    if (!target) return;
    target.focus({ preventScroll: true });
    const box = target.getBoundingClientRect();
    const frame = zoomView.getBoundingClientRect();
    if (box.right <= frame.left || box.left >= frame.right || box.bottom <= frame.top || box.top >= frame.bottom) {
      target.scrollIntoView?.({ block: "nearest", inline: "nearest" });
    }
  };

  const renderZoom = (focusBond?: number, focusAtom?: number) => {
    const problem = zoomProblem ? state.problems[zoomProblem] : undefined;
    if (!problem) return;
    const view = tiles.get(problem.id);
    zoomTitle.textContent = `Cut bonds: ${problem.name.trim() || "this problem"}`;
    zoomStatus.textContent = statusText(problem, view?.message);
    // Read before the view is emptied: an empty view loses its scroll position, and its width can differ.
    const viewWidth = zoomView.clientWidth;
    const shown = zoomView.querySelector(".b-zoom-structure");
    if (shown && zoomScaleShown !== undefined) {
      zoomPlace = { left: zoomView.scrollLeft, top: zoomView.scrollTop, width: viewWidth, height: zoomView.clientHeight, scale: zoomScaleShown, ...zoomOrigin(shown) };
    }
    zoomScaleShown = undefined;
    zoomView.replaceChildren();
    const fragments = problem.smiles && !problem.checking ? fragmentsOf(problem) : undefined;
    const depiction = problem.smiles ? depictTargetSmiles(problem.smiles) : undefined;
    if (!fragments || !problem.smiles || depiction?.status !== "drawn") {
      const text = doc.createElement("p");
      text.className = problem.checking ? "b-checking" : "b-refusal";
      text.textContent = problem.checking ? CHECKING : problem.refusal ?? "It cannot be cut here.";
      zoomView.append(text);
      return;
    }
    // As large as fills the view's width and the window's height left for it (the card's head and the pieces
    // line take the rest); nothing is known when the view is not laid out (tests), and the parting scale holds.
    const scale = zoomScale(depiction, { width: Math.max(0, viewWidth - 24), height: Math.max(0, win.innerHeight - 200) }, fragments.startHere !== null);
    const drawing = drawTile(doc, problem.smiles, fragments, problem.name, { scale, hitInset: ZOOM_HIT_INSET, startAtom: problem.startAtom });
    drawing.element.classList.add("b-zoom-structure");
    drawing.element.setAttribute("data-scale", scale.toFixed(3));
    zoomView.append(drawing.element);
    const pieces = doc.createElement("p");
    pieces.className = "b-pieces";
    pieces.textContent = piecesText(fragments);
    zoomView.append(pieces);
    zoomScaleShown = scale;
    if (zoomPlace) {
      // Back where it was; at another scale, the point at the view's centre stays at the centre.
      const place = zoomPlace;
      const ratio = scale / place.scale;
      const origin = zoomOrigin(drawing.element);
      zoomView.scrollLeft = Math.max(0, (place.left + place.width / 2 - place.x) * ratio + origin.x - place.width / 2);
      zoomView.scrollTop = Math.max(0, (place.top + place.height / 2 - place.y) * ratio + origin.y - place.height / 2);
    }
    if (focusBond !== undefined) zoomView.querySelector<SVGElement>(`[data-bond="${focusBond}"]`)?.focus();
    if (focusAtom !== undefined) zoomView.querySelector<SVGElement>(`[data-atom="${focusAtom}"]`)?.focus();
  };
  const openZoom = (problemId: string, opener: HTMLElement) => {
    zoomProblem = problemId;
    zoomOpener = opener;
    zoomPlace = undefined;
    zoomScaleShown = undefined;
    zoom.hidden = false;
    step2.toggleAttribute("inert", true);
    renderZoom();
    zoom.focus();
    scrollIndicators.update();
  };
  const closeZoom = () => {
    if (zoomProblem === undefined) return;
    const problemId = zoomProblem;
    zoomProblem = undefined;
    zoom.hidden = true;
    zoomView.replaceChildren();
    step2.toggleAttribute("inert", false);
    scrollIndicators.update();
    const opener = zoomOpener?.isConnected ? zoomOpener : tiles.get(problemId)?.root.querySelector<HTMLElement>(".b-zoom-open");
    zoomOpener = undefined;
    opener?.focus();
  };
  $("b-zoom-close").addEventListener("click", closeZoom);
  zoom.addEventListener("keydown", event => {
    if (event.key === "Escape") {
      event.preventDefault();
      closeZoom();
    }
  });
  zoomView.addEventListener("click", event => {
    if (!zoomProblem) return;
    const atom = (event.target as Element).closest?.("[data-atom]");
    if (atom) {
      tapAtom(zoomProblem, Number(atom.getAttribute("data-atom")), "zoom");
      return;
    }
    const bond = (event.target as Element).closest?.("[data-bond]");
    if (bond) tapBond(zoomProblem, Number(bond.getAttribute("data-bond")), "zoom");
  });
  zoomView.addEventListener("keydown", event => {
    if (!zoomProblem || (event.key !== "Enter" && event.key !== " ")) return;
    const atom = (event.target as Element).closest?.("[data-atom]");
    const bond = (event.target as Element).closest?.("[data-bond]");
    if (!atom && !bond) return;
    event.preventDefault();
    if (atom) tapAtom(zoomProblem, Number(atom.getAttribute("data-atom")), "zoom");
    else tapBond(zoomProblem, Number(bond!.getAttribute("data-bond")), "zoom");
  });

  // ---------------------------------------------------------------------------------------------------------
  // Steps

  const showStep = (next: 1 | 2) => {
    step = next;
    if (next === 1) closeZoom();
    // Step 1 is moved out of sight rather than hidden, so the editor keeps its size and view while Step 2 shows.
    step1.classList.toggle("b-away", next !== 1);
    step1.toggleAttribute("inert", next !== 1);
    // The editor lives inside Step 1, so it and every control it draws (its zoom group, its menus) leave the
    // accessibility tree and become unreachable by keyboard or pointer with it.
    step1.setAttribute("aria-hidden", String(next !== 1));
    step2.hidden = next !== 2;
    $("b-step1-tab").toggleAttribute("aria-current", next === 1);
    $("b-step2-tab").toggleAttribute("aria-current", next === 2);
    if (next === 1) $("b-step1-tab").setAttribute("aria-current", "step");
    else $("b-step2-tab").setAttribute("aria-current", "step");
    // While Step 2 shows, the editor is off: nothing can change the canvas behind the tiles.
    surface?.setActive(next === 1);
    scrollIndicators.update();
    updateDone();
  };

  /** Turn a verified reading into problems (Next, or a restored Step 2), and start their checks. */
  const applyReading = (molecules: readonly BuilderMolecule[]) => {
    const result = reconcile(state, molecules, typedNames);
    state = result.state;
    doneReport.replaceChildren();
    for (const view of tiles.values()) view.issues.replaceChildren();
    for (const id of Object.keys(state.problems)) {
      const view = tiles.get(id);
      if (!view) continue;
      const problem = state.problems[id]!;
      view.message = undefined;
      view.tapPending = false;
      if (view.name.value !== problem.name) view.name.value = problem.name;
      if (view.hint.value !== problem.hint) view.hint.value = problem.hint;
      if (view.time.value !== problem.timeLimit) view.time.value = problem.timeLimit;
      refreshTile(id);
    }
    layoutLevels();
    for (const id of result.needsName) requestName(id);
    for (const id of result.needsChecks) runChecks(id);
  };

  /** Wait for every append the editor accepted to be published; false when one never was. */
  const commitsPublished = async () => {
    const results = await Promise.all([...commitWaits].map(wait => wait.promise));
    return results.every(Boolean);
  };

  nextButton.addEventListener("click", () => {
    if (reading || restorePending) return;
    const at = generation;
    const stillCurrent = () => at === generation && !disposed;
    void track((async () => {
      reading = true;
      setReadRefusal(undefined);
      updateStep1();
      let live: BuilderSurface | undefined;
      try {
        // Every import under way lands first (its molecules belong in this reading).
        while (imports.size) await Promise.allSettled([...imports]);
        if (!stillCurrent()) return;
        // A label still being typed on the canvas is committed when it loses focus; wait for the editor to publish it.
        const active = doc.activeElement as HTMLElement | null;
        if (active && active !== doc.body) active.blur();
        await nextFrame(win);
        await nextFrame(win);
        live = surface;
        if (!stillCurrent() || !live?.ready) return;
        // Off from here: no shortcut, paste, click or import changes the canvas while it is read and while Step 2 shows.
        frozen = true;
        live.setActive(false);
        if (!(await commitsPublished())) {
          setReadRefusal(COMMIT_PENDING);
          return;
        }
        await nextFrame(win);
        const snapshot = live.document;
        if (!stillCurrent() || !snapshot) return;
        const outcome = readSnapshot(snapshot);
        if (outcome.status === "refused") {
          setReadRefusal(outcome.reason);
          return;
        }
        applyReading(outcome.molecules);
        showStep(2);
        scheduleSave();
        $("b-step2-title").scrollIntoView?.({ block: "start" });
        $<HTMLButtonElement>("b-back").focus();
      } finally {
        reading = false;
        frozen = false;
        if (step === 1 && live && surface === live && !disposed) live.setActive(true);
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

  function updateDone() {
    const waiting = Object.values(state.problems).some(problem => busy(problem));
    const unchecked = Object.values(state.problems).some(problem => problem.unchecked);
    const reason = restorePending ? DONE_RESTORING : doneRunning ? DONE_CHECKING_SET : waiting ? DONE_WAITS : unchecked ? DONE_NOT_CHECKED : "";
    doneButton.disabled = reason !== "";
    doneReason.textContent = reason;
  }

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

  doneButton.addEventListener("click", () => {
    if (doneButton.disabled) return;
    const version = editVersion;
    const { set, issues } = builderSetOf(state);
    // Problems with no target yet: the worker's own issues about them repeat what `issues` says.
    const noTarget = new Set<string>();
    state.levels.forEach((level, levelIndex) => level.problemIds.forEach((id, problemIndex) => {
      const problem = state.problems[id];
      if (!problem?.smiles || problem.refusal || problem.checking || problem.unchecked) noTarget.add(`${levelIndex}:${problemIndex}`);
    }));
    doneRunning = true;
    updateDone();
    doneReport.replaceChildren();
    const checkingLine = doc.createElement("p");
    checkingLine.className = "b-report-heading";
    checkingLine.textContent = DONE_CHECKING_SET;
    doneReport.append(checkingLine);
    void track((async () => {
      const reply = await checks.checkSet(set);
      doneRunning = false;
      updateDone();
      if (reply.status === "cancelled" || disposed) return;
      if (editVersion !== version) {
        doneReport.replaceChildren();
        const line = doc.createElement("p");
        line.className = "b-report-heading b-refused";
        line.textContent = SET_CHANGED;
        doneReport.append(line);
        return;
      }
      if (issues.length > 0 || reply.status === "refused") {
        const more = reply.status === "refused"
          ? reply.issues.filter(issue => !(issue.level !== undefined && noTarget.has(`${issue.level}:${issue.problem}`)) &&
            !issues.some(known => known.message === issue.message))
          : [];
        showIssues([...issues, ...more]);
        return;
      }
      const text = reply.text;
      deps.download(text, "structures.js");
      doneReport.replaceChildren();
      for (const view of tiles.values()) view.issues.replaceChildren();
      const heading = doc.createElement("p");
      heading.className = "b-report-heading b-ok";
      const problems = set.levels.reduce((sum, level) => sum + level.problems.length, 0);
      heading.textContent = `structures.js is ready: ${set.levels.length} level${set.levels.length === 1 ? "" : "s"}, ${problems} problem${problems === 1 ? "" : "s"}. The game reads it with no notices. If your browser did not save it, press Done again.`;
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
      again.addEventListener("click", () => deps.download(text, "structures.js"));
      doneReport.append(heading, how, again);
      doneShown = { report: heading, set: JSON.stringify(set) };
    })());
  });

  // ---------------------------------------------------------------------------------------------------------
  // Start over

  const clearProblems = () => {
    for (const id of tiles.keys()) checks.cancel(id);
    closeZoom();
    state = emptyState();
    for (const view of tiles.values()) view.root.remove();
    tiles.clear();
    fragmentsCache.clear();
    checkToken.clear();
    for (const view of levelViews.values()) view.root.remove();
    levelViews.clear();
  };

  $("b-start-over").addEventListener("click", () => {
    if (!deps.confirm(START_OVER_QUESTION)) return;
    // Imports and reads begun before this are dropped, and nothing waits for their appends any more.
    generation++;
    for (const wait of [...commitWaits]) wait.finish(true);
    checks.cancel(SET_TILE);
    store.remove();
    // A canvas still loading must open empty, not the drawing just discarded.
    restored = undefined;
    clearProblems();
    typedNames.clear();
    restorePending = false;
    doneRunning = false;
    importReport.replaceChildren();
    doneReport.replaceChildren();
    setReadRefusal(undefined);
    pasteBox.value = "";
    setNotice("draft-read", undefined);
    // A canvas not ready yet has nothing to clear: it is cleared once it is (clearIfStartedOver).
    if (surface?.ready) surface.newProblem();
    else clearOnReady = true;
    lastDocument = clearOnReady ? undefined : surface?.document;
    showStep(1);
    updateStep1();
    scheduleSave();
  });

  // ---------------------------------------------------------------------------------------------------------
  // Restore, and the editor

  if (restored) {
    state = { levels: restored.levels.map(level => ({ ...level, problemIds: [...level.problemIds] })), problems: {}, nextId: restored.nextId };
    // The problems' edits come back through a reading of the canvas the editor publishes (nothing derived is
    // trusted): until then (and, for a Step 1 draft, until Next) they wait as placeholders.
    const placeholders = Object.fromEntries(restored.problems.map(edits => [edits.id, { ...edits, read: { status: "refused" as const, objectId: edits.objectId, reason: "" } }]));
    state.problems = placeholders;
    if (!restored.document) state = { ...state, problems: {}, levels: state.levels.map(level => ({ ...level, problemIds: [] })) };
  }

  /** The editor refused to reopen the saved drawing unchanged: the whole draft goes, with one plain line. */
  const discardRestoredDraft = () => {
    store.remove();
    restored = undefined;
    restorePending = false;
    lastDocument = undefined;
    clearProblems();
    typedNames.clear();
    setNotice("draft-read", DRAFT_RESTORE_REFUSED_NOTICE);
  };

  /** The document the editor has published, once it has one (a restored drawing is published as the editor opens it). */
  const publishedDocument = (live: BuilderSurface) => new Promise<ChemDraftDocument | undefined>(resolve => {
    if (live.ready && live.document) {
      resolve(live.document);
      return;
    }
    const timer = setTimeout(() => { stop(); resolve(live.document); }, deps.commitWaitMs ?? COMMIT_WAIT_MS);
    const stop = live.subscribe(() => {
      if (!live.ready || !live.document) return;
      clearTimeout(timer);
      stop();
      resolve(live.document);
    });
  });

  /** A saved Step 2 rebuilt from the published document: read again, then the saved edits re-applied by object id or fingerprint. */
  const rebuildRestoredStep2 = async (live: BuilderSurface) => {
    const document = await publishedDocument(live);
    if (disposed || !restorePending) return;
    restorePending = false;
    if (!document) {
      updateStep1();
      updateDone();
      return;
    }
    lastDocument = document;
    const outcome = readSnapshot(document);
    if (outcome.status === "refused") {
      // The edits stay as placeholders for Next; the tutor sees why the canvas cannot be read.
      setReadRefusal(outcome.reason);
      updateStep1();
      updateDone();
      return;
    }
    applyReading(outcome.molecules);
    showStep(2);
    updateStep1();
  };

  const failCanvas = (error: unknown) => {
    if (disposed) return;
    console.error("Problem Setter: the drawing canvas failed.", error);
    // Only a file that would not load is a matter of the connection.
    canvasFailure = isChunkLoadError(error) ? EDITOR_FAILED : EDITOR_BROKEN;
    restorePending = false;
    const failed = doc.createElement("div");
    failed.className = "b-editor-loading";
    const text = doc.createElement("p");
    text.textContent = canvasFailure;
    const reload = doc.createElement("button");
    reload.type = "button";
    reload.className = "b-button b-primary b-reload";
    reload.textContent = "Reload";
    reload.addEventListener("click", () => {
      if (deps.reload) deps.reload();
      else win.location.reload();
    });
    failed.append(text, reload);
    editorHost.replaceChildren(failed);
    updateStep1();
    updateDone();
  };

  /** The canvas's code, tried again while a file of it will not load, unless the page or its drawing is discarded. */
  const loadCanvasCode = async () => {
    if (!deps.loadSurface) return;
    const at = generation;
    await loadWithRetry(() => deps.loadSurface!(), {
      target: win,
      cancelled: () => disposed || at !== generation,
      loadStylesheet: href => loadStylesheet(doc, href),
      ...deps.loadRetry
    });
  };

  const ready = (async () => {
    let created: BuilderSurface;
    try {
      await loadCanvasCode();
      if (disposed) return;
      try {
        created = await deps.createSurface(editorHost, restored?.document);
      } catch (error) {
        if (!isDraftRestoreRefused(error) || !restored?.document || disposed) throw error;
        discardRestoredDraft();
        created = await deps.createSurface(editorHost, undefined);
      }
    } catch (error) {
      failCanvas(error);
      return;
    }
    if (disposed) {
      created.dispose();
      return;
    }
    surface = created;
    editorHost.querySelector(".b-editor-loading")?.remove();
    if (restored) setNotice("draft-read", DRAFT_BACK);
    // Start over came before the canvas was ready: it opens empty, before anything is saved or Next is enabled.
    const clearIfStartedOver = () => {
      if (!clearOnReady || !created.ready) return;
      clearOnReady = false;
      created.newProblem();
    };
    clearIfStartedOver();
    cleanup.push(created.subscribe(() => {
      clearIfStartedOver();
      updateStep1();
      const document = created.document;
      if (document && document !== lastDocument && created.ready && !restorePending) {
        lastDocument = document;
        // Until the page has settled, a new document is the editor's own first one, not an edit.
        scheduleSave(settled);
      }
      settle();
    }));
    if ((step as 1 | 2) === 2) created.setActive(false);
    updateStep1();
    if (restorePending) await rebuildRestoredStep2(created);
    settle();
  })();
  void track(ready);

  updateStep1();
  updateDone();

  return {
    ready,
    get state() { return state; },
    get step() { return step; },
    async settle() {
      while (pending.size) await Promise.allSettled([...pending]);
      if (saveTimer !== undefined) saveNow();
    },
    dispose() {
      disposed = true;
      for (const remove of cleanup.splice(0)) remove();
      for (const wait of [...commitWaits]) wait.finish(false);
      if (ownChecks) checks.dispose();
      else for (const id of tiles.keys()) checks.cancel(id);
      surface?.dispose();
      root.replaceChildren();
    }
  };
}
