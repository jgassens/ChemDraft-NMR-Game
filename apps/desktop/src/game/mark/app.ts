/**
 * Mark Elliott's NMR Match page logic (free-draw-version.html sections 7-9: header, level navigation,
 * countdown timer with grace period, score, celebration, confetti, debug panel, splash screen), with
 * the fragment-assembly mode of his v7 page (click an open valence, then another, to join; Break a Bond;
 * Undo; Reset; Load structures.js), bound to ChemDraft: every molecule is a ChemDraft molecule edited with
 * ChemDraft's operations and drawn by ChemDraft (drawEditor.ts, assembly.ts, moleculeLayer.ts), read for
 * the predictor and the answer check as the classic game reads a drawing (molecule.ts; Fragments mode's
 * structure with the exact hydrogen counts of assembledStructure.ts), with the ChemDraft predictor for both
 * spectra and the game's identity code for answers. His rule-based predictor, SMILES writer and molecule
 * renderer are not used, and a loaded structures.js is read as data, never run. In Fragments mode the page
 * is laid out so that nothing covers the fragments (fragmentLayout.ts), and they live in a world the
 * player scrolls or drags (assembly.ts).
 */
import * as OCL from "openchemlib";
import type { ChemDraftDocument } from "@chemdraft/chem-core";
import { MODEL_DOWNLOAD_MB } from "@nmr-game/core/predictor";
import { readAssembledGraph } from "./assembledStructure";
import { DEFAULT_VIEW, FragmentAssembly, type FragmentView, type JoinedBondRef, type PortRef } from "./assembly";
import { renderDrawingCanvas } from "./drawCanvas";
import { DrawingEditor, type DrawTool } from "./drawEditor";
import { renderFragmentCanvas, renderFragmentOverlay } from "./fragmentCanvas";
import { fragmentPageLayout, type FragmentPageLayout, type Size } from "./fragmentLayout";
import { fragmentsForProblem, fragmentsSupportTarget } from "./fragments";
import {
  DEFAULT_PROBLEM_TIME_SEC, LEVELS, problemTimeLimit, TIMER_GRACE_PERIOD_SEC, type MarkLevel, type MarkProblem
} from "./levels";
import {
  combinedAtomId, elementCounts, formulaFromCounts, fragmentSmiles, hillOrder, pageMolecules, readMolecule, stereoCenters, toCanvas,
  type Point, type ReadMolecule
} from "./molecule";
import { MoleculeLayer } from "./moleculeLayer";
import { multipletLabel, predictionToMultiplets, sourceLabel, type MarkMultiplet } from "./multiplets";
import { createMarkPredictor, type MarkPredictor, type ModelStatus } from "./predictor";
import { isSolved, targetIdentity } from "./solved";
import { ppmAtX, renderDualSpectra } from "./spectrumRenderer";
import { parseStructuresFile } from "./structuresFile";

export type GameMode = "draw" | "fragments";

export interface MarkGameOptions {
  /** Replace the worker-backed predictor (tests). */
  createPredictor?: (onStatus: (status: ModelStatus) => void) => MarkPredictor;
  /** Milliseconds between the last edit and its prediction. */
  debounceMs?: number;
  /** Auto-dismiss the splash screen (on by default). */
  autoDismissSplash?: boolean;
}

export interface MarkGame {
  readonly editor: DrawingEditor;
  readonly assembly: FragmentAssembly;
  loadProblem(problemIdx: number, levelIdx?: number): void;
  setMode(mode: GameMode): void;
  dismissSplashScreen(): void;
  /** Re-read the drawing after an edit made outside the pointer handlers. */
  refresh(): void;
  dispose(): void;
}

/** How far (CSS px) a pointer may move on empty space and still count as a tap rather than a pan. */
const TAP_SLOP = 6;
const SPLASH_MIN_MS = 3000;
const SPLASH_MAX_MS = 15000;

type PredictionState = "empty" | "pending" | "ready" | "failed";

interface TargetState {
  problem: MarkProblem;
  molecule: OCL.Molecule;
  counts: Record<string, number>;
  formula: string;
  multiplets: MarkMultiplet[];
  state: PredictionState;
}

function byId<T extends HTMLElement = HTMLElement>(doc: Document, id: string): T {
  const element = doc.getElementById(id);
  if (!element) throw new Error(`NMR Match page is missing #${id}`);
  return element as T;
}

function readFileText(file: File): Promise<string> {
  if (typeof file.text === "function") return file.text();
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.onerror = () => reject(reader.error ?? new Error("Could not read the file"));
    reader.readAsText(file);
  });
}

export function mountMarkGame(doc: Document = document, options: MarkGameOptions = {}): MarkGame {
  const win = doc.defaultView ?? window;
  const $ = <T extends HTMLElement = HTMLElement>(id: string) => byId<T>(doc, id);
  const drawCanvas = $<HTMLCanvasElement>("draw-canvas");
  const fragmentCanvas = $<HTMLCanvasElement>("fragment-canvas");
  const fragmentViewport = $("fragment-viewport");
  const fragmentWorld = $("fragment-world");
  const fragmentOverlay = $<HTMLCanvasElement>("fragment-overlay");
  const drawLayer = new MoleculeLayer($("draw-molecules"));
  const fragmentLayer = new MoleculeLayer($("fragment-molecules"));
  const nmrCanvas = $<HTMLCanvasElement>("nmr-canvas");
  const confettiCanvas = $<HTMLCanvasElement>("confetti-canvas");
  const spectrumPanel = $("spectrum-panel");
  // What Fragments mode's page layout places (fragmentLayout.ts).
  const workspace = $("workspace-container");
  const modeSwitch = $("mode-switch");
  const hudRight = $("hud-right");
  const congratsOverlay = $("congrats-overlay");
  const fragmentToolbar = $("fragment-toolbar");
  const LAID_OUT = [modeSwitch, hudRight, congratsOverlay, spectrumPanel, fragmentViewport, fragmentOverlay, fragmentCanvas];
  const debounceMs = options.debounceMs ?? 250;
  const cleanup: (() => void)[] = [];
  const listen = <K extends keyof WindowEventMap>(
    target: Window | HTMLElement, type: K | string, handler: (event: never) => void, opts?: AddEventListenerOptions
  ) => {
    target.addEventListener(type, handler as EventListener, opts);
    cleanup.push(() => target.removeEventListener(type, handler as EventListener, opts));
  };

  let levels: readonly MarkLevel[] = LEVELS;
  let defaultTimeSec = DEFAULT_PROBLEM_TIME_SEC;
  let gracePeriodSec = TIMER_GRACE_PERIOD_SEC;
  let currentLevelIndex = 0;
  let currentProblemIndex = 0;
  let mode: GameMode = "draw";
  let target!: TargetState;
  let hoverPpm: number | null = null;
  let isMatched = false;
  let isDebugMode = false;
  let nextButtonTimer: ReturnType<typeof setTimeout> | undefined;
  let overlayAnimId: number | null = null;
  let overlayAnimProgress = 0;
  let glowPulsePhase = 0;
  let disposed = false;

  let totalScore = 0;
  let timerEnabled = true;
  let splashDismissed = false;
  let problemTimeLimitSec = 0;
  let graceRemainingSec = gracePeriodSec;
  /** Problems scored this session: each scores once, however often it is solved, left and revisited. */
  const scoredProblems = new WeakSet<MarkProblem>();
  let timeRemainingSec = 0;
  let isTimeExpired = false;
  let timerIntervalId: ReturnType<typeof setInterval> | null = null;
  let timerLastTickMs = 0;

  // The drawing (a ChemDraft document) and its chemistry, read again after every edit.
  const editor = new DrawingEditor(() => recomputeAndRenderAll());
  let drawnRead: ReadMolecule = readMolecule(editor.document);
  let drawnMolecule: OCL.Molecule = drawnRead.molecule;
  let drawnChiral = new Set<number>();
  let predicted: MarkMultiplet[] = [];
  let liveState: PredictionState = "empty";
  let liveRevision = 0;
  let liveAbort: AbortController | undefined;
  let liveTimer: ReturnType<typeof setTimeout> | undefined;
  let targetAbort: AbortController | undefined;

  // Fragments mode (his v7 page): the assembly and its pointer state.
  const assembly = new FragmentAssembly();
  let assemblyProblem: MarkProblem | null = null;
  /** Why the current problem has no fragments to assemble (shown in Fragments mode), or null. */
  let fragmentNotice: string | null = null;
  /** That the current problem's fragments wrote stereo marks, which were ignored (shown while nothing else is), or null. */
  let fragmentInfo: string | null = null;
  let selectedPort: PortRef | null = null;
  let hoverPort: PortRef | null = null;
  let breakBondMode = false;
  let hoverJoinedBond: JoinedBondRef | null = null;
  /**
   * Dragging a cluster: the last world point, and where (client position) the pointer went down and whether
   * it has moved since (a tap without moving cancels the selected port; a drag keeps it).
   */
  let fragmentDrag: { fragmentId: number; pointerId: number; last: Point; start: Point; moved: boolean } | null = null;
  /** Dragging the world itself (empty space under the pointer): the last client position, and as fragmentDrag. */
  let fragmentPan: { pointerId: number; start: Point; last: Point; moved: boolean } | null = null;
  /** Fragments mode's page layout as last applied (null in Draw mode). */
  let fragmentPage: FragmentPageLayout | null = null;

  const shownAt = win.performance.now();
  let modelStatus: ModelStatus = { state: "loading" };
  const predictor = (options.createPredictor ?? createMarkPredictor)(status => {
    const wasLoaded = modelStatus.state === "loaded";
    modelStatus = status;
    if (disposed) return;
    renderModelStatus();
    maybeAutoDismissSplash();
    // Both spectra come from the same predictor: refresh them when the GNN becomes available.
    if (status.state === "loaded" && !wasLoaded && target) {
      predictTarget();
      scheduleLivePrediction(0);
    }
  });

  /** The page's drawing as the predictor and the answer check read it: Draw mode's page, or the primary cluster with its open valences as H (structureGraph). */
  const readActive = (): ReadMolecule => mode === "draw"
    ? readMolecule(editor.document)
    : readAssembledGraph(assembly.structureGraph());
  const activeDocument = (): ChemDraftDocument => (mode === "draw" ? editor.document : assembly.document);

  /* ------------------------------------------------------------------ */
  /* Model status: splash progress bar and the spectrum header chip      */
  /* ------------------------------------------------------------------ */
  function modelFraction(): number {
    if (modelStatus.state !== "loading") return 1;
    const progress = modelStatus.progress;
    if (!progress) return 0;
    const total = progress.totalBytes ?? MODEL_DOWNLOAD_MB * 1e6;
    return Math.max(0, Math.min(1, progress.downloadedBytes / total));
  }

  function modelText(): string {
    if (modelStatus.state === "loaded") return "ChemDraft NMR model ready (GNN)";
    if (modelStatus.state === "unavailable") return "NMR model unavailable: HOSE lookup predictions";
    const progress = modelStatus.progress;
    const total = progress?.totalBytes ?? MODEL_DOWNLOAD_MB * 1e6;
    const done = progress?.downloadedBytes ?? 0;
    return `Downloading NMR model ${(done / 1e6).toFixed(1)} / ${(total / 1e6).toFixed(0)} MB`;
  }

  function renderModelStatus(): void {
    $("splash-bar-fill").style.width = `${(modelFraction() * 100).toFixed(1)}%`;
    $("splash-model-status").textContent = modelText();
    const chip = $("model-status");
    if (modelStatus.state === "loaded") {
      chip.classList.add("hidden");
    } else {
      chip.classList.remove("hidden");
      chip.textContent = modelStatus.state === "loading"
        ? `GNN ${Math.round(modelFraction() * 100)}% · HOSE meanwhile`
        : "HOSE lookup (GNN unavailable)";
      chip.title = modelText();
    }
    if (isDebugMode) updateDebugPanel();
  }

  /* ------------------------------------------------------------------ */
  /* Predictions                                                         */
  /* ------------------------------------------------------------------ */
  function predictTarget(): void {
    targetAbort?.abort();
    const controller = new AbortController();
    targetAbort = controller;
    const current = target;
    current.state = "pending";
    predictor.predict({ format: "smiles", value: current.problem.smiles }, [], controller.signal).then(prediction => {
      if (controller.signal.aborted || current !== target) return;
      current.multiplets = predictionToMultiplets(prediction.result);
      current.state = "ready";
      afterPrediction();
    }, () => {
      if (controller.signal.aborted || current !== target) return;
      current.multiplets = [];
      current.state = "failed";
      afterPrediction();
    });
  }

  /** Predict the current drawing after the debounce; a later edit supersedes it. */
  function scheduleLivePrediction(delay = debounceMs): void {
    liveAbort?.abort();
    liveAbort = undefined;
    if (liveTimer !== undefined) clearTimeout(liveTimer);
    const revision = ++liveRevision;
    if (drawnRead.status === "empty") {
      predicted = [];
      liveState = "empty";
      return;
    }
    if (!drawnRead.structure) {
      // Not something the predictor can be given unchanged (readGameDrawing's lossy decline).
      predicted = [];
      liveState = "failed";
      return;
    }
    // The previous peaks belong to the previous drawing (their atom indices to its structure): drop them
    // now, so they are neither shown nor mapped onto this drawing while its own prediction is pending.
    predicted = [];
    liveState = "pending";
    const structure = drawnRead.structure;
    // Structure atom indices, so the multiplets point back at the drawing (drawnRead.atomIds).
    const atomIds = drawnRead.atomIds.map((_, index) => String(index));
    liveTimer = setTimeout(() => {
      liveTimer = undefined;
      const controller = new AbortController();
      liveAbort = controller;
      predictor.predict(structure, atomIds, controller.signal).then(prediction => {
        if (controller.signal.aborted || revision !== liveRevision) return;
        predicted = predictionToMultiplets(prediction.result, prediction.atomIds);
        liveState = "ready";
        afterPrediction();
      }, () => {
        if (controller.signal.aborted || revision !== liveRevision) return;
        predicted = [];
        liveState = "failed";
        afterPrediction();
      });
    }, delay);
  }

  function afterPrediction(): void {
    if (disposed) return;
    updateStereoBadge();
    updateDebugPanel();
    renderDrawing();
    renderSpectra();
  }

  function diastereotopicAtoms(): Set<number> {
    return new Set(predicted.filter(m => m.isDiastereotopic).flatMap(m => m.atoms));
  }

  /* ------------------------------------------------------------------ */
  /* Rendering                                                           */
  /* ------------------------------------------------------------------ */
  /** Canvas positions of structure atoms (indices into drawnRead.atomIds). */
  function structureAtomPositions(indices: Iterable<number>): Point[] {
    const positions = new Map<string, Point>();
    for (const molecule of pageMolecules(activeDocument())) {
      for (const atom of molecule.atoms) {
        positions.set(combinedAtomId(molecule.id, atom.id), mode === "draw" ? toCanvas(atom) : assembly.toCanvas(atom));
      }
    }
    return [...indices].flatMap(index => {
      const point = positions.get(drawnRead.atomIds[index] ?? "");
      return point ? [point] : [];
    });
  }

  function renderDrawing(): void {
    if (mode === "fragments") {
      const state = { selectedPort, hoverPort, breakBondMode, hoverJoinedBond };
      // The world fills the viewport's client area (inside any scrollbars) and grows to hold every cluster.
      const view = fragmentView();
      const world = assembly.worldSize({
        ...view, width: fragmentViewport.clientWidth || view.width, height: fragmentViewport.clientHeight || view.height
      });
      fragmentWorld.style.width = `${world.width}px`;
      fragmentWorld.style.height = `${world.height}px`;
      const scroll = { x: fragmentViewport.scrollLeft, y: fragmentViewport.scrollTop };
      renderFragmentCanvas(fragmentCanvas, assembly, state, { viewport: fragmentPage?.viewport ?? { minX: 0, minY: 0, maxX: 0, maxY: 0 }, scroll });
      fragmentLayer.render(assembly.document, world.width, world.height, { zoom: assembly.zoom, openValenceBondIds: assembly.openValenceBondIds() });
      renderFragmentOverlay(fragmentOverlay, assembly, state, scroll);
      return;
    }
    renderDrawingCanvas(drawCanvas, editor, {
      chiralCenters: structureAtomPositions(drawnChiral), diastereotopic: structureAtomPositions(diastereotopicAtoms())
    }, spectrumPanel.offsetHeight);
    const rect = drawCanvas.getBoundingClientRect();
    drawLayer.render(editor.document, rect.width, rect.height);
  }

  function predictedEmptyText(): string {
    if (liveState === "failed") return "No ChemDraft prediction for this structure (check valences)";
    if (liveState === "pending") return "Predicting ¹H NMR...";
    return mode === "draw" ? "Draw a molecule above to see live ¹H NMR prediction" : "Assemble fragments above to see live ¹H NMR prediction";
  }

  function renderSpectra(): void {
    renderDualSpectra(nmrCanvas, {
      target: target?.multiplets ?? [],
      predicted,
      targetEmptyText: target?.state === "failed" ? "Target spectrum unavailable" : "Loading target spectrum...",
      predictedEmptyText: predictedEmptyText(),
      overlayAnimProgress,
      glowPulsePhase,
      hoverPpm
    });
  }

  function updateRemainingFormulaHUD(): void {
    const targetCounts = target.counts;
    const drawnCounts = elementCounts(drawnMolecule);
    const remainingParts: string[] = [];
    const excessWarnings: string[] = [];
    for (const el of hillOrder([...Object.keys(targetCounts), ...Object.keys(drawnCounts)])) {
      const diff = (targetCounts[el] || 0) - (drawnCounts[el] || 0);
      if (diff > 0) {
        remainingParts.push(`${el}${diff > 1 ? diff : ""}`);
      } else if (diff < 0) {
        const overBy = Math.abs(diff);
        excessWarnings.push(overBy > 1 ? `Used too much ${el} (+${overBy})` : `Used too much ${el}`);
      }
    }
    const cardEl = $("remaining-formula-card");
    const formulaEl = $("remaining-formula-display");
    const warningEl = $("excess-atoms-warning");
    if (excessWarnings.length > 0) {
      cardEl.className = "bg-rose-50/95 backdrop-blur-md border border-rose-300 rounded-2xl px-4 py-2 shadow-md shadow-rose-200/40 flex flex-col items-end transition-colors";
      formulaEl.textContent = remainingParts.length > 0 ? remainingParts.join(" ") : "0 left";
      formulaEl.className = "font-mono-code text-xl sm:text-2xl font-bold tracking-tight text-rose-700";
      warningEl.textContent = excessWarnings.join(" • ");
      warningEl.classList.remove("hidden");
    } else if (remainingParts.length === 0) {
      cardEl.className = "bg-emerald-50/95 backdrop-blur-md border border-emerald-300 rounded-2xl px-4 py-2 shadow-md shadow-emerald-200/40 flex flex-col items-end transition-colors";
      formulaEl.textContent = "All atoms placed ✓";
      formulaEl.className = "font-mono-code text-lg sm:text-xl font-bold tracking-tight text-emerald-700";
      warningEl.classList.add("hidden");
    } else {
      cardEl.className = "bg-white/95 backdrop-blur-md border border-slate-200/90 rounded-2xl px-4 py-2 shadow-md shadow-slate-200/50 flex flex-col items-end transition-colors";
      formulaEl.textContent = remainingParts.join(" ");
      formulaEl.className = "font-mono-code text-xl sm:text-2xl font-bold tracking-tight text-blue-700";
      warningEl.classList.add("hidden");
    }
    // His v7 page has no atoms-remaining card.
    cardEl.classList.toggle("hidden", mode === "fragments");
  }

  function updateStereoBadge(): void {
    const stereoBadge = $("stereo-badge");
    if (mode === "draw" && (drawnChiral.size > 0 || predicted.some(m => m.isDiastereotopic))) {
      stereoBadge.classList.remove("hidden");
      stereoBadge.textContent = "Chiral / Diastereotopic ¹H splitting active";
    } else {
      stereoBadge.classList.add("hidden");
    }
  }

  /* ------------------------------------------------------------------ */
  /* Match diagnostics and debug panel                                   */
  /* ------------------------------------------------------------------ */
  function evaluateMatchDiagnostics(): { matched: boolean; reason: string } {
    if (drawnRead.status === "empty") return { matched: false, reason: "Canvas is empty" };
    if (!drawnRead.structure) return { matched: false, reason: drawnRead.message ?? "This drawing cannot be read" };
    const drawnFormula = formulaFromCounts(elementCounts(drawnMolecule));
    if (mode === "fragments") {
      // His v7 wording; solved still means the same identity, not a spectrum comparison.
      if (drawnFormula !== target.formula) {
        return { matched: false, reason: `Formula mismatch (Target ${target.formula} vs Assembled ${drawnFormula})` };
      }
      if (!isSolved(target.problem.smiles, drawnRead.structure)) return { matched: false, reason: "Same formula, different structure" };
      const unusedCount = assembly.unusedFragments();
      const suffix = unusedCount > 0 ? ` (${unusedCount} distractor fragment${unusedCount > 1 ? "s" : ""} unused)` : "";
      return { matched: true, reason: `100% Match!${suffix}` };
    }
    if (drawnFormula !== target.formula) {
      return { matched: false, reason: `Formula mismatch (${drawnFormula} ≠ ${target.formula})` };
    }
    if (isSolved(target.problem.smiles, drawnRead.structure)) return { matched: true, reason: "100% Match!" };
    return { matched: false, reason: "Same formula, different structure" };
  }

  function peakLines(prefix: string, multiplets: readonly MarkMultiplet[], state: PredictionState): string[] {
    if (multiplets.length === 0) return [`${prefix}: ${state === "pending" ? "predicting..." : state === "failed" ? "prediction failed" : "—"}`];
    return multiplets.map(m => `${prefix}: ${multipletLabel(m)}${m.jCouplings.length ? ` J ${[...new Set(m.jCouplings)].map(j => j.toFixed(1)).join("/")} Hz` : ""} · ${sourceLabel(m.source)}`);
  }

  function predictorText(): string {
    const model = modelStatus.state === "loaded"
      ? "GNN (HOSE where the GNN declines)"
      : modelStatus.state === "unavailable"
        ? "HOSE lookup (GNN unavailable)"
        : `HOSE lookup while the GNN downloads (${Math.round(modelFraction() * 100)}%)`;
    return `ChemDraft NMR predictor: ${model}. Answer check: OpenChemLib identity (${targetIdentity(target.problem.smiles) ? "ready" : "unreadable target"}).`;
  }

  function updateDebugPanel(diag = evaluateMatchDiagnostics()): void {
    const panel = $("debug-panel");
    const wasShown = !panel.classList.contains("hidden");
    panel.classList.toggle("hidden", !isDebugMode);
    if (wasShown !== isDebugMode) relayoutFragments();
    if (!isDebugMode) return;
    $("debug-target-smiles").textContent = `${target.molecule.toIsomericSmiles()}  (${target.problem.name})`;
    if (mode === "fragments") {
      $("debug-drawn-smiles").textContent = assembly.summaries().join(" | ") || "—";
    } else {
      const drawnSmilesList = fragmentSmiles(drawnMolecule);
      $("debug-drawn-smiles").textContent = drawnSmilesList.length > 0 ? drawnSmilesList.join("  .  ") : "(empty canvas)";
    }
    const reasonEl = $("debug-match-reason");
    reasonEl.textContent = diag.reason;
    reasonEl.className = diag.matched
      ? "px-1.5 py-0.5 rounded bg-emerald-900/90 text-[10px] text-emerald-300 font-semibold"
      : "px-1.5 py-0.5 rounded bg-rose-950/90 text-[10px] text-rose-300";
    const diffEl = $("debug-multiplet-diff");
    diffEl.replaceChildren(...[
      ...peakLines("T", target.multiplets, target.state),
      ...peakLines("D", predicted, liveState)
    ].map(line => {
      const row = doc.createElement("div");
      row.textContent = line;
      return row;
    }));
    $("debug-predictor").textContent = predictorText();
  }

  /* ------------------------------------------------------------------ */
  /* State synchronisation                                               */
  /* ------------------------------------------------------------------ */
  function recomputeAndRenderAll(): void {
    if (disposed) return;
    drawnRead = readActive();
    drawnMolecule = drawnRead.molecule;
    drawnChiral = stereoCenters(drawnMolecule);
    scheduleLivePrediction();

    setFormula($("drawn-formula"), formulaFromCounts(elementCounts(drawnMolecule)));
    updateRemainingFormulaHUD();
    updateStereoBadge();

    const diag = evaluateMatchDiagnostics();
    updateDebugPanel(diag);
    const matchPill = $("match-pill");
    const matchDot = $("match-dot");
    const matchText = $("match-text");
    if (diag.matched) {
      matchPill.className = mode === "fragments"
        ? "flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200 transition-colors"
        : "flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold bg-emerald-50 text-emerald-700 border border-emerald-300 transition-colors";
      matchDot.className = "w-2 h-2 rounded-full bg-emerald-500 animate-ping";
      matchText.textContent = mode === "fragments" ? "Spectrum Matched!" : "Matched!";
      if (!isMatched) {
        isMatched = true;
        triggerMatchCelebration();
      }
    } else {
      isMatched = false;
      hideMatchCelebration();
      // A solve stopped the countdown; it resumes once the problem is unsolved again (edit, Undo, Reset,
      // mode switch). runTimer leaves it stopped when the timer is off or this problem's time is up.
      if (splashDismissed && timerIntervalId === null) runTimer();
      if (isTimeExpired) {
        matchPill.className = "flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium bg-amber-50 text-amber-700 border border-amber-300 transition-colors";
        matchDot.className = "w-2 h-2 rounded-full bg-amber-500";
        matchText.textContent = "Time's Up (250 pts)";
      } else {
        matchPill.className = "flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium bg-slate-100 text-slate-600 border border-slate-200 transition-colors";
        matchDot.className = "w-2 h-2 rounded-full bg-slate-400";
        matchText.textContent = mode === "draw" && editor.isEmpty ? "Ready" : "In Progress";
      }
    }
    updateTimerDisplay();
    updateFragmentNotice();
    renderDrawing();
    renderSpectra();
  }

  function updateFragmentNotice(): void {
    const notice = $("fragment-notice");
    // Why there are no fragments, else why the last deal, join or break could not be drawn as asked.
    const text = mode === "fragments" ? fragmentNotice ?? assembly.notice ?? fragmentInfo : null;
    notice.textContent = text ?? "";
    notice.classList.toggle("hidden", text === null);
    // The notices sit beside or above the fragments, never over them.
    relayoutFragments();
  }

  function populateLevelDropdown(): void {
    const select = $<HTMLSelectElement>("level-select");
    select.replaceChildren(...levels.map((lvl, idx) => {
      const opt = doc.createElement("option");
      opt.value = String(idx);
      opt.textContent = `${lvl.title} (${lvl.problems.length})`;
      return opt;
    }));
    select.value = String(currentLevelIndex);
  }

  function loadProblem(problemIdx: number, levelIdx = currentLevelIndex): void {
    currentLevelIndex = ((levelIdx % levels.length) + levels.length) % levels.length;
    const level = levels[currentLevelIndex];
    currentProblemIndex = ((problemIdx % level.problems.length) + level.problems.length) % level.problems.length;
    const problem = level.problems[currentProblemIndex];
    $<HTMLSelectElement>("level-select").value = String(currentLevelIndex);

    const molecule = OCL.Molecule.fromSmiles(problem.smiles);
    const counts = elementCounts(molecule);
    target = { problem, molecule, counts, formula: formulaFromCounts(counts), multiplets: [], state: "pending" };
    predictTarget();

    $("problem-counter").textContent = `Problem ${currentProblemIndex + 1} / ${level.problems.length}`;
    setFormula($("target-formula-badge"), target.formula);
    $("problem-hint-label").textContent = problem.hint || problem.name;

    editor.reset();
    if (mode === "fragments") dealFragments();
    else {
      assemblyProblem = null;
      fragmentNotice = null;
      fragmentInfo = null;
    }
    isMatched = false;
    hideMatchCelebration();
    if (splashDismissed) startProblemTimer(problemTimeLimit(problem, defaultTimeSec));
    else resetTimerState(problemTimeLimit(problem, defaultTimeSec));
    recomputeAndRenderAll();
  }

  function advanceToNextProblem(): void {
    const level = levels[currentLevelIndex];
    if (currentProblemIndex + 1 < level.problems.length) loadProblem(currentProblemIndex + 1, currentLevelIndex);
    else loadProblem(0, currentLevelIndex + 1);
  }

  /* ------------------------------------------------------------------ */
  /* Celebration                                                         */
  /* ------------------------------------------------------------------ */
  function triggerMatchCelebration(): void {
    stopProblemTimer();
    let earnedPoints: number;
    let breakdown: string;
    if (scoredProblems.has(target.problem)) {
      // Switching modes or editing and re-solving the same problem scores it only once.
      earnedPoints = 0;
      breakdown = "Already scored for this problem";
    } else if (!timerEnabled) {
      earnedPoints = 500;
      breakdown = "+500 pts (timer off)";
    } else {
      const timeFraction = problemTimeLimitSec > 0 ? Math.max(0, timeRemainingSec / problemTimeLimitSec) : 0;
      const basePoints = isTimeExpired ? 250 : 500;
      const speedBonus = isTimeExpired ? 0 : Math.round(500 * timeFraction);
      earnedPoints = basePoints + speedBonus;
      breakdown = isTimeExpired
        ? `+${earnedPoints} pts (Solved after timer)`
        : `+${earnedPoints} pts (${basePoints} base + ${speedBonus} speed bonus • ${timeRemainingSec.toFixed(1)}s left)`;
    }
    totalScore += earnedPoints;
    scoredProblems.add(target.problem);
    updateScoreDisplay();

    const level = levels[currentLevelIndex];
    const problem = level.problems[currentProblemIndex];
    const isLastInLevel = currentProblemIndex === level.problems.length - 1;
    const hasNextLevel = currentLevelIndex < levels.length - 1;
    const subtitle = $("congrats-subtitle");
    const nextBtnText = $("btn-congrats-next").querySelector("span")!;
    $("congrats-score-breakdown").textContent = breakdown;
    if (isLastInLevel && hasNextLevel) {
      subtitle.textContent = `Level Complete! You solved ${problem.name} and mastered ${level.title}.`;
      nextBtnText.textContent = `Start ${levels[currentLevelIndex + 1].title}`;
    } else if (isLastInLevel && !hasNextLevel) {
      subtitle.textContent = `Amazing! You solved ${problem.name} and completed all levels!`;
      nextBtnText.textContent = "Restart Level 1";
    } else if (mode === "fragments") {
      subtitle.textContent = `You assembled ${problem.name} and matched its ¹H NMR spectrum!`;
      nextBtnText.textContent = "Next Problem";
    } else {
      subtitle.textContent = `Spot on! You elucidated ${problem.name} (${target.formula}).`;
      nextBtnText.textContent = "Next Problem";
    }
    const ctaWrap = $("next-problem-cta-wrap");
    ctaWrap.classList.add("hidden");
    $("congrats-overlay").classList.remove("hidden");
    relayoutFragments();
    startConfettiBurst();
    startSpectrumOverlayAnimation();
    clearTimeout(nextButtonTimer);
    nextButtonTimer = setTimeout(() => {
      ctaWrap.classList.remove("hidden");
      relayoutFragments();
    }, 2400);
  }

  function startSpectrumOverlayAnimation(): void {
    if (overlayAnimId !== null) win.cancelAnimationFrame(overlayAnimId);
    const startTime = win.performance.now();
    const durationMs = 750;
    const animateOverlay = (now: number) => {
      if (!isMatched || disposed) {
        overlayAnimProgress = 0;
        overlayAnimId = null;
        if (!disposed) renderSpectra();
        return;
      }
      const rawT = Math.min(1, (now - startTime) / durationMs);
      overlayAnimProgress = rawT < 0.5 ? 4 * rawT * rawT * rawT : 1 - Math.pow(-2 * rawT + 2, 3) / 2;
      glowPulsePhase += 0.08;
      renderSpectra();
      overlayAnimId = win.requestAnimationFrame(animateOverlay);
    };
    overlayAnimId = win.requestAnimationFrame(animateOverlay);
  }

  function hideMatchCelebration(): void {
    clearTimeout(nextButtonTimer);
    if (overlayAnimId !== null) {
      win.cancelAnimationFrame(overlayAnimId);
      overlayAnimId = null;
    }
    overlayAnimProgress = 0;
    glowPulsePhase = 0;
    const congrats = $("congrats-overlay");
    const wasShown = !congrats.classList.contains("hidden");
    congrats.classList.add("hidden");
    $("next-problem-cta-wrap").classList.add("hidden");
    if (wasShown) relayoutFragments();
  }

  /* ------------------------------------------------------------------ */
  /* Timer and score                                                     */
  /* ------------------------------------------------------------------ */
  function updateScoreDisplay(): void {
    $("score-display").textContent = totalScore.toLocaleString();
  }

  function updateTimerDisplay(): void {
    const timerEl = $("timer-display");
    const pillEl = $("timer-pill");
    const barFillEl = $("timer-bar-fill");
    $("timer-bar-track").classList.toggle("hidden", !timerEnabled);
    if (!timerEnabled) {
      timerEl.textContent = "Off";
      pillEl.className = "flex items-center gap-1 font-mono-code text-xs font-bold text-slate-400";
      return;
    }
    const isInGrace = graceRemainingSec > 0 && !isMatched && !isTimeExpired;
    const clampedRemaining = Math.max(0, timeRemainingSec);
    const ratio = isInGrace ? 1 : (problemTimeLimitSec > 0 ? Math.max(0, Math.min(1, clampedRemaining / problemTimeLimitSec)) : 0);
    timerEl.textContent = isInGrace ? `Starts in ${Math.ceil(graceRemainingSec)}s` : `${clampedRemaining.toFixed(1)}s`;
    barFillEl.style.width = `${(ratio * 100).toFixed(2)}%`;
    if (isMatched) {
      pillEl.className = "flex items-center gap-1 font-mono-code text-xs font-bold text-emerald-600";
      barFillEl.className = "h-full bg-emerald-500 transition-[width,background-color] duration-200 ease-out origin-left";
    } else if (isInGrace) {
      pillEl.className = "flex items-center gap-1 font-mono-code text-xs font-bold text-indigo-600";
      barFillEl.className = "h-full bg-gradient-to-r from-indigo-500 to-blue-500 transition-[width,background-color] duration-150 ease-linear origin-left";
    } else if (ratio <= 0) {
      pillEl.className = "flex items-center gap-1 font-mono-code text-xs font-bold text-rose-600";
      barFillEl.className = "h-full bg-rose-600 transition-[width,background-color] duration-100 ease-linear origin-left";
    } else if (ratio <= 0.25) {
      pillEl.className = "flex items-center gap-1 font-mono-code text-xs font-bold text-rose-600 animate-pulse";
      barFillEl.className = "h-full bg-gradient-to-r from-rose-600 to-red-500 transition-[width,background-color] duration-100 ease-linear origin-left animate-pulse";
    } else if (ratio <= 0.5) {
      pillEl.className = "flex items-center gap-1 font-mono-code text-xs font-bold text-amber-600";
      barFillEl.className = "h-full bg-gradient-to-r from-amber-500 to-orange-500 transition-[width,background-color] duration-100 ease-linear origin-left";
    } else {
      pillEl.className = "flex items-center gap-1 font-mono-code text-xs font-bold text-blue-700";
      barFillEl.className = "h-full bg-gradient-to-r from-blue-500 to-emerald-500 transition-[width,background-color] duration-100 ease-linear origin-left";
    }
  }

  function stopProblemTimer(): void {
    if (timerIntervalId !== null) {
      clearInterval(timerIntervalId);
      timerIntervalId = null;
    }
  }

  function resetTimerState(durationSec: number): void {
    stopProblemTimer();
    problemTimeLimitSec = durationSec;
    graceRemainingSec = gracePeriodSec;
    timeRemainingSec = durationSec;
    isTimeExpired = false;
    updateTimerDisplay();
  }

  function runTimer(): void {
    stopProblemTimer();
    if (!timerEnabled || isMatched || isTimeExpired) return;
    timerLastTickMs = win.performance.now();
    timerIntervalId = setInterval(() => {
      if (isMatched) {
        stopProblemTimer();
        return;
      }
      const now = win.performance.now();
      let dt = (now - timerLastTickMs) / 1000;
      timerLastTickMs = now;
      if (graceRemainingSec > 0) {
        if (dt <= graceRemainingSec) {
          graceRemainingSec -= dt;
          dt = 0;
        } else {
          dt -= graceRemainingSec;
          graceRemainingSec = 0;
        }
      }
      if (dt > 0) timeRemainingSec = Math.max(0, timeRemainingSec - dt);
      if (timeRemainingSec <= 0 && !isTimeExpired) {
        isTimeExpired = true;
        stopProblemTimer();
        $("match-pill").className = "flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium bg-amber-50 text-amber-700 border border-amber-300 transition-colors";
        $("match-dot").className = "w-2 h-2 rounded-full bg-amber-500";
        $("match-text").textContent = "Time's Up (Solve for 250 pts)";
      }
      updateTimerDisplay();
    }, 100);
  }

  function startProblemTimer(durationSec: number): void {
    resetTimerState(durationSec);
    runTimer();
  }

  /* ------------------------------------------------------------------ */
  /* Confetti                                                            */
  /* ------------------------------------------------------------------ */
  let confettiAnimId: number | null = null;
  function startConfettiBurst(): void {
    const ctx = confettiCanvas.getContext("2d");
    if (!ctx) return;
    const dpr = win.devicePixelRatio || 1;
    const rect = confettiCanvas.getBoundingClientRect();
    confettiCanvas.width = Math.round(rect.width * dpr);
    confettiCanvas.height = Math.round(rect.height * dpr);
    const colors = ["#2563eb", "#10b981", "#f59e0b", "#ec4899", "#8b5cf6", "#06b6d4"];
    const particles = Array.from({ length: 110 }, () => ({
      x: rect.width * (0.2 + Math.random() * 0.6),
      y: rect.height * 0.22,
      vx: (Math.random() - 0.5) * 11,
      vy: -Math.random() * 9 - 2,
      size: Math.random() * 7 + 4,
      color: colors[Math.floor(Math.random() * colors.length)],
      rot: Math.random() * Math.PI * 2,
      vRot: (Math.random() - 0.5) * 0.25,
      life: 1.0
    }));
    if (confettiAnimId !== null) win.cancelAnimationFrame(confettiAnimId);
    const step = () => {
      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.clearRect(0, 0, rect.width, rect.height);
      let alive = 0;
      for (const p of particles) {
        p.x += p.vx;
        p.y += p.vy;
        p.vy += 0.28;
        p.vx *= 0.99;
        p.rot += p.vRot;
        p.life -= 0.012;
        if (p.life > 0 && p.y < rect.height + 20) {
          alive++;
          ctx.save();
          ctx.translate(p.x, p.y);
          ctx.rotate(p.rot);
          ctx.globalAlpha = Math.max(0, p.life);
          ctx.fillStyle = p.color;
          ctx.fillRect(-p.size / 2, -p.size / 4, p.size, p.size * 0.55);
          ctx.restore();
        }
      }
      ctx.restore();
      if (alive > 0 && !disposed) confettiAnimId = win.requestAnimationFrame(step);
      else {
        confettiAnimId = null;
        ctx.clearRect(0, 0, confettiCanvas.width, confettiCanvas.height);
      }
    };
    confettiAnimId = win.requestAnimationFrame(step);
  }

  /* ------------------------------------------------------------------ */
  /* Formulas: plain in Draw mode, with subscripts in Fragments mode (v7) */
  /* ------------------------------------------------------------------ */
  function setFormula(element: HTMLElement, formula: string): void {
    if (mode !== "fragments") {
      element.textContent = formula;
      return;
    }
    element.replaceChildren(...formula.split(/(\d+)/).filter(part => part !== "").map(part => {
      if (!/^\d+$/.test(part)) return doc.createTextNode(part);
      const sub = doc.createElement("sub");
      sub.textContent = part;
      return sub;
    }));
  }

  /* ------------------------------------------------------------------ */
  /* Fragments mode: dealing, Break a Bond button, layout area           */
  /* ------------------------------------------------------------------ */
  const shownElement = (element: Element) => !element.classList.contains("hidden");

  function sizeOf(element: HTMLElement, fallback: Size): Size {
    return element.offsetWidth > 0 && element.offsetHeight > 0 ? { width: element.offsetWidth, height: element.offsetHeight } : fallback;
  }

  /** The notices / Debug column's size: measured, else his panel sizes for what it shows. */
  function hudSize(): Size {
    const shown = [...hudRight.children].filter(shownElement) as HTMLElement[];
    if (shown.length === 0) return { width: 0, height: 0 };
    const fallback = shown.reduce((size, child) => {
      // His w-80 sm:w-96 Debug panel and max-w-xs notice.
      const own = child.id === "debug-panel" ? { width: win.innerWidth >= 640 ? 384 : 320, height: 258 } : { width: 320, height: 40 };
      return { width: Math.max(size.width, own.width), height: size.height + (size.height > 0 ? 6 : 0) + own.height };
    }, { width: 0, height: 0 });
    return sizeOf(hudRight, fallback);
  }

  /**
   * Lay Fragments mode's page out (fragmentLayout.ts) so that nothing covers the fragment viewport, and
   * apply it. Returns whether anything moved.
   */
  function applyFragmentLayout(): boolean {
    if (mode !== "fragments") return false;
    const width = workspace.clientWidth || win.innerWidth;
    const height = workspace.clientHeight || Math.max(1, win.innerHeight - 52);
    const card = congratsOverlay.firstElementChild as HTMLElement | null;
    const layout = fragmentPageLayout({
      width, height,
      toolbar: sizeOf(fragmentToolbar, { width: 152, height: 136 }),
      modeSwitch: sizeOf(modeSwitch, { width: 142, height: 30 }),
      hud: hudSize(),
      ...(shownElement(congratsOverlay) && card ? { congrats: sizeOf(card, { width: Math.min(448, width - 32), height: 170 }) } : {}),
      // His h-[300px] sm:h-[325px].
      spectrumHeight: win.innerWidth >= 640 ? 325 : 300
    });
    const before = JSON.stringify(fragmentPage);
    fragmentPage = layout;
    const px = (value: number) => `${Math.round(value)}px`;
    const place = (element: HTMLElement, box: { minX: number; minY: number; maxX: number; maxY: number }) => {
      element.style.left = px(box.minX);
      element.style.top = px(box.minY);
      element.style.width = px(box.maxX - box.minX);
      element.style.height = px(box.maxY - box.minY);
    };
    modeSwitch.style.left = px(layout.modeSwitch.minX);
    modeSwitch.style.top = px(layout.modeSwitch.minY);
    modeSwitch.style.transform = "none";
    hudRight.style.top = px(layout.hud?.minY ?? 16);
    if (layout.congrats) congratsOverlay.style.top = px(layout.congrats.minY);
    spectrumPanel.style.top = px(layout.spectrum.minY);
    spectrumPanel.style.height = px(layout.spectrum.maxY - layout.spectrum.minY);
    spectrumPanel.style.bottom = "auto";
    place(fragmentViewport, layout.viewport);
    place(fragmentOverlay, layout.viewport);
    fragmentCanvas.style.height = px(layout.contentHeight);
    // A window too small for the minimum viewport and spectrum scrolls rather than overlapping them.
    workspace.style.overflowY = layout.contentHeight > height ? "auto" : "";
    return JSON.stringify(layout) !== before;
  }

  /** Back to Mark's page as it is in Draw mode. */
  function clearFragmentLayout(): void {
    for (const element of LAID_OUT) {
      for (const property of ["left", "top", "width", "height", "bottom", "transform"] as const) element.style[property] = "";
    }
    workspace.style.overflowY = "";
    workspace.scrollTop = 0;
    fragmentPage = null;
  }

  /** Lay the page out again after something on it changed size or appeared, and redraw what moved. */
  function relayoutFragments(): void {
    if (!applyFragmentLayout()) return;
    renderDrawing();
    renderSpectra();
  }

  /** The fragment viewport as the assembly places clusters in it. */
  function fragmentView(): FragmentView {
    if (!fragmentPage) return DEFAULT_VIEW;
    const { viewport } = fragmentPage;
    return {
      width: viewport.maxX - viewport.minX, height: viewport.maxY - viewport.minY,
      pageLeft: viewport.minX, pageTop: viewport.minY, pageWidth: workspace.clientWidth || win.innerWidth
    };
  }

  function resetFragmentPointerState(): void {
    selectedPort = null;
    hoverPort = null;
    hoverJoinedBond = null;
    breakBondMode = false;
    fragmentDrag = null;
    fragmentPan = null;
    updateBreakBondButtonUI();
  }

  /** Lay out the current problem's fragments afresh (his loadProblem fragment set-up; also Reset). */
  function dealFragments(): void {
    let templates: ReturnType<typeof fragmentsForProblem> = [];
    const name = target.problem.name;
    try {
      templates = fragmentsForProblem(target.problem);
      fragmentNotice = templates.length > 0 ? null : `No fragments could be made for ${name}. Switch to Draw mode to solve it.`;
    } catch (err) {
      templates = [];
      fragmentNotice = `Fragments could not be made for ${name} (${(err as Error).message}). Switch to Draw mode to solve it.`;
    }
    if (fragmentNotice === null && !fragmentsSupportTarget(target.problem.smiles)) {
      // Fragments mode builds no stereochemistry, so a target that states some could never be matched.
      templates = [];
      fragmentNotice = `${name} states stereochemistry (an E/Z double bond or a stereocentre), which Fragments mode does not build. Switch to Draw mode to solve it.`;
    }
    fragmentInfo = templates.some(template => template.statedStereo)
      ? "Stereo marks in this problem's fragments were ignored: Fragments mode builds no stereochemistry."
      : null;
    applyFragmentLayout();
    assembly.load(templates, fragmentView());
    if (templates.length > 0 && readAssembledGraph(assembly.structureGraph()).status === "unreadable") {
      // Never offer a deal whose structure cannot be read back (and so never predicted or checked).
      fragmentNotice = `The fixed fragment of ${name} cannot be written as a structure. Switch to Draw mode to solve it.`;
      fragmentInfo = null;
      assembly.load([], fragmentView());
    }
    fragmentViewport.scrollLeft = 0;
    fragmentViewport.scrollTop = 0;
    assemblyProblem = target.problem;
    resetFragmentPointerState();
  }

  function updateBreakBondButtonUI(): void {
    const btn = $("btn-break-bond");
    const label = $("break-bond-label");
    if (breakBondMode) {
      btn.className = "px-3 py-2 rounded-xl flex items-center gap-2 text-xs font-bold text-white bg-rose-600 hover:bg-rose-700 border border-rose-700 shadow-xs transition cursor-pointer";
      label.textContent = "Cancel Break";
      fragmentViewport.style.cursor = "crosshair";
    } else {
      btn.className = "px-3 py-2 rounded-xl flex items-center gap-2 text-xs font-bold text-rose-700 bg-rose-50/80 hover:bg-rose-100 border border-rose-200/90 transition cursor-pointer";
      label.textContent = "Break a Bond";
      fragmentViewport.style.cursor = "default";
    }
  }

  function undoFragmentAction(): void {
    if (!assembly.undo()) return;
    selectedPort = null;
    hoverPort = null;
    hoverJoinedBond = null;
    recomputeAndRenderAll();
  }

  /* ------------------------------------------------------------------ */
  /* Mode switch                                                         */
  /* ------------------------------------------------------------------ */
  function setMode(next: GameMode): void {
    mode = next;
    for (const button of doc.querySelectorAll<HTMLButtonElement>(".mode-btn")) {
      const active = button.dataset.mode === next;
      button.setAttribute("aria-pressed", String(active));
      button.className = active
        ? "mode-btn px-2.5 py-1 rounded-lg text-xs font-semibold transition active:scale-95 bg-blue-600 text-white border border-blue-600 shadow-sm"
        : "mode-btn px-2.5 py-1 rounded-lg text-xs font-semibold transition active:scale-95 text-slate-600 hover:text-slate-900 hover:bg-slate-100 border border-transparent";
    }
    const fragments = next === "fragments";
    $("draw-toolbar").classList.toggle("hidden", fragments);
    drawCanvas.classList.toggle("hidden", fragments);
    $("draw-molecules").classList.toggle("hidden", fragments);
    $("fragment-toolbar").classList.toggle("hidden", !fragments);
    fragmentCanvas.classList.toggle("hidden", !fragments);
    fragmentViewport.classList.toggle("hidden", !fragments);
    fragmentOverlay.classList.toggle("hidden", !fragments);
    // His v7 page has neither the atoms-remaining card nor the drawing hint.
    $("remaining-formula-card").classList.toggle("hidden", fragments);
    $("draw-hint").classList.toggle("hidden", fragments);
    $("drawn-formula-label").textContent = fragments ? "Assembled:" : "Drawn:";
    $("debug-drawn-label").textContent = fragments ? "Assembled SMILES (per component):" : "Drawn SMILES (OpenChemLib):";
    setFormula($("target-formula-badge"), target.formula);
    editor.cancelDrag();
    if (fragments) applyFragmentLayout();
    else clearFragmentLayout();
    if (fragments && assemblyProblem !== target.problem) dealFragments();
    else resetFragmentPointerState();
    recomputeAndRenderAll();
    renderSpectra();
  }

  /* ------------------------------------------------------------------ */
  /* Pointer, toolbar and keyboard events                                */
  /* ------------------------------------------------------------------ */
  function pointerPos(evt: MouseEvent | TouchEvent): Point {
    const rect = drawCanvas.getBoundingClientRect();
    const touch = "touches" in evt ? evt.touches[0] : undefined;
    const clientX = touch ? touch.clientX : (evt as MouseEvent).clientX;
    const clientY = touch ? touch.clientY : (evt as MouseEvent).clientY;
    return { x: clientX - rect.left, y: clientY - rect.top };
  }

  function handleDrawPointerDown(evt: MouseEvent | TouchEvent): void {
    if (mode !== "draw") return;
    const specRect = spectrumPanel.getBoundingClientRect();
    const touch = "touches" in evt ? evt.touches[0] : undefined;
    const clientY = touch ? touch.clientY : (evt as MouseEvent).clientY;
    if (clientY >= specRect.top - 4) return;
    editor.pointerDown(pointerPos(evt));
  }

  function handleDrawPointerMove(evt: MouseEvent | TouchEvent): void {
    if (mode !== "draw") return;
    if ("touches" in evt && evt.touches.length === 0) return;
    editor.pointerMove(pointerPos(evt));
    renderDrawing();
  }

  listen(drawCanvas, "mousedown", (e: MouseEvent) => handleDrawPointerDown(e));
  listen(win, "mousemove", (e: MouseEvent) => handleDrawPointerMove(e));
  listen(win, "mouseup", () => editor.pointerUp());
  listen(drawCanvas, "touchstart", (e: TouchEvent) => { e.preventDefault(); handleDrawPointerDown(e); }, { passive: false });
  listen(drawCanvas, "touchmove", (e: TouchEvent) => { e.preventDefault(); handleDrawPointerMove(e); }, { passive: false });
  listen(drawCanvas, "touchend", (e: TouchEvent) => { e.preventDefault(); editor.pointerUp(); }, { passive: false });

  listen(nmrCanvas, "mousemove", (evt: MouseEvent) => {
    const rect = nmrCanvas.getBoundingClientRect();
    const ppm = ppmAtX(evt.clientX - rect.left, rect.width);
    if (ppm >= 0 && ppm <= 12) {
      hoverPpm = ppm;
      $("hover-ppm-readout").textContent = `δ = ${ppm.toFixed(2)} ppm`;
    } else {
      hoverPpm = null;
    }
    renderSpectra();
  });
  listen(nmrCanvas, "mouseleave", () => {
    hoverPpm = null;
    $("hover-ppm-readout").textContent = "Hover spectrum for δ (ppm)";
    renderSpectra();
  });

  const toolButtons = [...doc.querySelectorAll<HTMLButtonElement>(".tool-btn")];
  for (const button of toolButtons) {
    listen(button, "click", () => {
      for (const other of toolButtons) other.classList.remove("active", "bg-blue-600", "text-white", "shadow-xs");
      button.classList.add("active", "bg-blue-600", "text-white", "shadow-xs");
      editor.activeTool = button.dataset.tool as DrawTool;
    });
  }
  listen($("btn-undo"), "click", () => editor.undo());
  listen($("btn-clear"), "click", () => editor.clear());
  listen($("btn-prev-problem"), "click", () => {
    if (currentProblemIndex > 0) {
      loadProblem(currentProblemIndex - 1, currentLevelIndex);
    } else {
      const prevLevelIdx = (currentLevelIndex - 1 + levels.length) % levels.length;
      loadProblem(levels[prevLevelIdx].problems.length - 1, prevLevelIdx);
    }
  });
  listen($("btn-next-problem"), "click", advanceToNextProblem);
  listen($("btn-congrats-next"), "click", advanceToNextProblem);
  listen($("level-select"), "change", (e: Event) => loadProblem(0, parseInt((e.target as HTMLSelectElement).value, 10)));
  listen($("debug-mode-checkbox"), "change", (e: Event) => {
    isDebugMode = (e.target as HTMLInputElement).checked;
    updateDebugPanel();
  });
  listen($("timer-toggle-checkbox"), "change", (e: Event) => {
    timerEnabled = (e.target as HTMLInputElement).checked;
    if (timerEnabled && splashDismissed) runTimer();
    else stopProblemTimer();
    updateTimerDisplay();
  });
  for (const button of doc.querySelectorAll<HTMLButtonElement>(".mode-btn")) {
    listen(button, "click", () => setMode(button.dataset.mode === "fragments" ? "fragments" : "draw"));
  }

  /*
   * Fragments mode pointer events: his v7 handlers, plus dragging a fragment or cluster to move it and
   * dragging empty space to pan the world (mouse, pen and touch alike; the wheel and trackpad scroll it).
   */
  /** The world point under the pointer. */
  function fragmentPointer(evt: PointerEvent): Point {
    const rect = fragmentViewport.getBoundingClientRect();
    return { x: evt.clientX - rect.left + fragmentViewport.scrollLeft, y: evt.clientY - rect.top + fragmentViewport.scrollTop };
  }

  const capturePointer = (e: PointerEvent) => {
    try {
      fragmentViewport.setPointerCapture?.(e.pointerId);
    } catch {
      // Pointer capture is best effort (an untrusted or synthetic event cannot be captured).
    }
  };

  listen(fragmentViewport, "pointermove", (e: PointerEvent) => {
    if (mode !== "fragments" || fragmentDrag || fragmentPan) return;
    const { x: mx, y: my } = fragmentPointer(e);
    if (breakBondMode) {
      hoverJoinedBond = assembly.hitTestJoinedBond(mx, my);
      fragmentViewport.style.cursor = hoverJoinedBond ? "pointer" : "crosshair";
      renderDrawing();
      return;
    }
    hoverPort = assembly.hitTestOpenPort(mx, my);
    fragmentViewport.style.cursor = hoverPort ? "pointer" : assembly.hitTestCluster(mx, my) !== null ? "grab" : "default";
    renderDrawing();
  });

  listen(fragmentViewport, "pointerdown", (e: PointerEvent) => {
    if (mode !== "fragments") return;
    const { x: mx, y: my } = fragmentPointer(e);
    const startPan = () => {
      const at = { x: e.clientX, y: e.clientY };
      fragmentPan = { pointerId: e.pointerId, start: at, last: at, moved: false };
      capturePointer(e);
    };
    if (breakBondMode) {
      const joined = assembly.hitTestJoinedBond(mx, my);
      if (!joined) {
        startPan();
        return;
      }
      const broken = assembly.breakBond(joined.fragAId, joined.portAId, fragmentView());
      selectedPort = null;
      hoverJoinedBond = null;
      if (broken) {
        breakBondMode = false;
        updateBreakBondButtonUI();
        recomputeAndRenderAll();
      } else {
        // Refused (assembly.notice says why); the drawing is as it was.
        updateFragmentNotice();
        renderDrawing();
      }
      return;
    }
    const hit = assembly.hitTestOpenPort(mx, my);
    if (!hit) {
      // A selected port stays selected through a drag or a pan (on a phone the port to join may be a
      // screen away); a tap off the ports without moving cancels it (endFragmentDrag), as Escape does.
      const fragmentId = assembly.hitTestCluster(mx, my);
      if (fragmentId !== null) {
        fragmentDrag = { fragmentId, pointerId: e.pointerId, last: { x: mx, y: my }, start: { x: e.clientX, y: e.clientY }, moved: false };
        capturePointer(e);
        fragmentViewport.style.cursor = "grabbing";
      } else {
        startPan();
      }
      return;
    }
    if (!selectedPort) {
      selectedPort = hit;
      renderDrawing();
      return;
    }
    if (selectedPort.fragmentId === hit.fragmentId && selectedPort.portId === hit.portId) {
      selectedPort = null;
      renderDrawing();
      return;
    }
    if (assembly.join(selectedPort, hit, fragmentView())) {
      selectedPort = null;
      recomputeAndRenderAll();
    } else {
      // Refused: the notice now says why (already bonded, different orders, no layout), or is cleared, so it
      // always matches this attempt; the drawing is as it was.
      if (assembly.notice !== null) selectedPort = null;
      updateFragmentNotice();
      renderDrawing();
    }
  });

  const beyondTap = (gesture: { start: Point }, e: PointerEvent) => Math.hypot(e.clientX - gesture.start.x, e.clientY - gesture.start.y) > TAP_SLOP;
  /** End of a press off the ports: a tap (no movement past TAP_SLOP) cancels the selected port. */
  const endPress = (moved: boolean, e: PointerEvent) => {
    if (moved || e.type !== "pointerup" || !selectedPort) return;
    selectedPort = null;
    renderDrawing();
  };
  const moveFragmentDrag = (e: PointerEvent) => {
    if (fragmentPan && e.pointerId === fragmentPan.pointerId) {
      if (beyondTap(fragmentPan, e)) fragmentPan.moved = true;
      fragmentViewport.scrollLeft -= e.clientX - fragmentPan.last.x;
      fragmentViewport.scrollTop -= e.clientY - fragmentPan.last.y;
      fragmentPan.last = { x: e.clientX, y: e.clientY };
      renderDrawing();
      return;
    }
    if (!fragmentDrag || e.pointerId !== fragmentDrag.pointerId) return;
    if (beyondTap(fragmentDrag, e)) fragmentDrag.moved = true;
    // Keep the pointer, and so the piece it holds, inside the viewport: never under the page's other UI.
    const rect = fragmentViewport.getBoundingClientRect();
    const clientX = rect.width > 0 ? Math.max(rect.left, Math.min(rect.right, e.clientX)) : e.clientX;
    const clientY = rect.height > 0 ? Math.max(rect.top, Math.min(rect.bottom, e.clientY)) : e.clientY;
    const x = clientX - rect.left + fragmentViewport.scrollLeft;
    const y = clientY - rect.top + fragmentViewport.scrollTop;
    assembly.moveCluster(fragmentDrag.fragmentId, x - fragmentDrag.last.x, y - fragmentDrag.last.y);
    fragmentDrag.last = { x, y };
    renderDrawing();
  };
  const endFragmentDrag = (e: PointerEvent) => {
    if (fragmentPan && e.pointerId === fragmentPan.pointerId) {
      const { moved } = fragmentPan;
      fragmentPan = null;
      endPress(moved, e);
      return;
    }
    if (!fragmentDrag || e.pointerId !== fragmentDrag.pointerId) return;
    const { moved } = fragmentDrag;
    fragmentDrag = null;
    fragmentViewport.style.cursor = breakBondMode ? "crosshair" : "grab";
    renderDrawing();
    endPress(moved, e);
  };
  listen(win, "pointermove", moveFragmentDrag);
  listen(win, "pointerup", endFragmentDrag);
  listen(win, "pointercancel", endFragmentDrag);
  // The canvases under and over the viewport follow its scroll.
  listen(fragmentViewport, "scroll", () => {
    if (mode === "fragments") renderDrawing();
  });

  listen($("btn-break-bond"), "click", () => {
    if (!breakBondMode && !assembly.hasJoinedBonds()) return;
    breakBondMode = !breakBondMode;
    selectedPort = null;
    hoverJoinedBond = null;
    updateBreakBondButtonUI();
    renderDrawing();
  });
  listen($("btn-frag-undo"), "click", undoFragmentAction);
  listen($("btn-frag-reset"), "click", () => {
    dealFragments();
    recomputeAndRenderAll();
  });

  /* Load structures.js: read as data (structuresFile.ts), never executed. */
  const fileInput = $<HTMLInputElement>("structures-file-input");
  listen($("btn-load-structures"), "click", () => fileInput.click());
  listen(fileInput, "change", async () => {
    const file = fileInput.files?.[0];
    if (!file) return;
    try {
      const bank = parseStructuresFile(await readFileText(file));
      if (disposed) return;
      levels = bank.levels;
      defaultTimeSec = bank.defaultTimeSec ?? DEFAULT_PROBLEM_TIME_SEC;
      gracePeriodSec = bank.gracePeriodSec ?? TIMER_GRACE_PERIOD_SEC;
      // A long name is cut short with an ellipsis (markup.ts); the whole name is its tooltip.
      const label = $("loaded-bank-label");
      label.textContent = file.name;
      label.title = file.name;
      populateLevelDropdown();
      loadProblem(0, 0);
    } catch (err) {
      win.alert(`Failed to load structures.js: ${(err as Error).message}`);
    }
    fileInput.value = "";
  });

  listen(win, "keydown", (e: KeyboardEvent) => {
    const targetEl = e.target as HTMLElement | null;
    if (targetEl && (targetEl.tagName === "SELECT" || targetEl.tagName === "INPUT" || targetEl.tagName === "TEXTAREA")) return;
    if (mode === "fragments") {
      // His v7 keys: Ctrl/Cmd+Z undoes the last bond action, Escape cancels a selection or Break a Bond.
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
        e.preventDefault();
        undoFragmentAction();
      }
      if (e.key === "Escape") {
        selectedPort = null;
        if (breakBondMode) {
          breakBondMode = false;
          updateBreakBondButtonUI();
        }
        renderDrawing();
      }
      return;
    }
    const click = (tool: string) => doc.querySelector<HTMLButtonElement>(`[data-tool="${tool}"]`)?.click();
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z") {
      e.preventDefault();
      editor.undo();
    } else if (e.key === "1") click("bond-1");
    else if (e.key === "2") click("bond-2");
    else if (e.key === "3") click("bond-3");
    else if (e.key.toLowerCase() === "e") click("erase");
  });

  // A resize never moves a fragment: the page is laid out again and the world scrolls in the new viewport.
  listen(win, "resize", () => {
    applyFragmentLayout();
    renderDrawing();
    renderSpectra();
  });
  // Whatever changes the size of the toolbar, the notices or the card lays the page out again.
  const ResizeObserverClass = (win as Window & { ResizeObserver?: typeof ResizeObserver }).ResizeObserver;
  if (ResizeObserverClass) {
    const observer = new ResizeObserverClass(() => relayoutFragments());
    for (const element of [hudRight, $("fragment-toolbar"), modeSwitch, workspace]) observer.observe(element);
    cleanup.push(() => observer.disconnect());
  }

  /* ------------------------------------------------------------------ */
  /* Splash screen                                                       */
  /* ------------------------------------------------------------------ */
  function dismissSplashScreen(): void {
    const splash = $("splash-screen");
    if (splash.dataset.dismissed === "true") return;
    splash.dataset.dismissed = "true";
    splashDismissed = true;
    splash.classList.add("opacity-0", "pointer-events-none");
    // The first problem's timer starts as the splash screen fades out.
    startProblemTimer(problemTimeLimit(target.problem, defaultTimeSec));
    setTimeout(() => splash.classList.add("hidden"), 500);
  }

  /** Mark dismissed his splash after 3 s; it now also waits (up to 15 s) for the model download. */
  function maybeAutoDismissSplash(): void {
    if (options.autoDismissSplash === false || splashDismissed) return;
    const elapsed = win.performance.now() - shownAt;
    if (elapsed >= SPLASH_MAX_MS || (elapsed >= SPLASH_MIN_MS && modelStatus.state !== "loading")) dismissSplashScreen();
  }
  listen($("btn-skip-splash"), "click", dismissSplashScreen);
  if (options.autoDismissSplash !== false) {
    const splashTimers = [setTimeout(maybeAutoDismissSplash, SPLASH_MIN_MS), setTimeout(maybeAutoDismissSplash, SPLASH_MAX_MS)];
    cleanup.push(() => splashTimers.forEach(clearTimeout));
  }

  populateLevelDropdown();
  loadProblem(0, 0);
  renderModelStatus();

  return {
    editor,
    assembly,
    loadProblem,
    setMode,
    dismissSplashScreen,
    refresh: recomputeAndRenderAll,
    dispose() {
      disposed = true;
      stopProblemTimer();
      clearTimeout(nextButtonTimer);
      if (liveTimer !== undefined) clearTimeout(liveTimer);
      liveAbort?.abort();
      targetAbort?.abort();
      if (overlayAnimId !== null) win.cancelAnimationFrame(overlayAnimId);
      if (confettiAnimId !== null) win.cancelAnimationFrame(confettiAnimId);
      for (const remove of cleanup) remove();
      predictor.close();
    }
  };
}
