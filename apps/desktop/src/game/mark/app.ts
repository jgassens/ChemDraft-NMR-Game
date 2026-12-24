/**
 * Mark Elliott's NMR Match page logic (free-draw-version.html sections 7-9: header, level navigation,
 * countdown timer with grace period, score, celebration, confetti, debug panel, splash screen), with
 * the fragment-assembly mode of his v7 page (click an open valence, then another, to join; Break a Bond;
 * Undo; Reset; Load structures.js), bound to ChemDraft: Draw mode's canvas is ChemDraft's own editor
 * (chemdraftSurface.tsx: MainWindow in the game configuration, as the classic game runs it; his toolbar
 * selects its tools), every fragment is a ChemDraft molecule edited with ChemDraft's operations and drawn
 * by ChemDraft (assembly.ts, moleculeLayer.ts), and both are read for the predictor and the answer check
 * as the classic game reads a drawing (molecule.ts readDrawing: readGameDrawing on the active page;
 * Fragments mode's structure with the exact hydrogen counts of assembledStructure.ts), with the ChemDraft
 * predictor for both spectra and the game's identity code for answers. His rule-based predictor, SMILES
 * writer and molecule renderer are not used, and a loaded structures.js is read as data, never run. In
 * Fragments mode the page is laid out so that nothing covers the fragments (fragmentLayout.ts), and they
 * live in a world the player scrolls or drags (assembly.ts). With the build area chosen in the options panel and
 * offered at the window's width (options.ts), Fragments' board is in build mode (buildArea.ts): the board follows the
 * setting at the deal and whenever it may (switchBoardToSetting), and nothing is scored before the player's first
 * action on the board.
 */
import * as OCL from "openchemlib";
import type { ChemDraftDocument } from "@chemdraft/chem-core";
import { detectShortcutPlatform, type ShortcutPlatform } from "@chemdraft/shortcut-engine";
import { MODEL_DOWNLOAD_MB } from "@nmr-game/core/predictor";
import { installGameBrowserGuard } from "../browserShortcuts";
import { readAssembledGraph } from "./assembledStructure";
import { assignmentReadout, type PeakAssignment } from "./assignments";
import { DEFAULT_VIEW, FragmentAssembly, type Box as WorldBox, type FragmentView, type JoinedBondRef, type PortRef } from "./assembly";
import { BUILD_AREA_CHECK_PILL, BUILD_AREA_CHECK_PROMPT, BUILD_AREA_JOIN_NOTICE, boardBuildAreaLine } from "./buildArea";
import { renderDrawBackdrop } from "./drawBackdrop";
import { DRAW_COVER_ATTRIBUTE, markToolForKey, type DrawSurface, type DrawSurfaceFactory, type DrawTool } from "./drawSurface";
import { renderFragmentCanvas, renderFragmentOverlay } from "./fragmentCanvas";
import { fragmentPageLayout, isLandscapePhoneSize, MIN_SPECTRUM_HEIGHT, type FragmentPageLayout, type Size } from "./fragmentLayout";
import { hasCoarsePrimaryPointer, isPhoneSize, isUprightPhoneSize, landscapeDrawSwitchLeft, UPRIGHT_PHONE_SPECTRUM_HEIGHT } from "./phoneLayout";
import { checkBeforeDeal, dealHasSpareCard } from "./fragmentCheck";
import { fragmentsForProblem, fragmentsSupportTarget } from "./fragments";
import { createFragmentCarry } from "./fragmentCarry";
import {
  DEFAULT_PROBLEM_TIME_SEC, LEVELS, problemTimeLimit, TIMER_GRACE_PERIOD_SEC, type MarkLevel, type MarkProblem
} from "./levels";
import {
  combinedAtomId, elementCounts, formulaFromCounts, fragmentSmiles, hillOrder, pageMolecules, readDrawing, stereoCenters,
  type Point, type ReadMolecule
} from "./molecule";
import { MoleculeLayer } from "./moleculeLayer";
import { multipletLabel, sourceLabel, type MarkMultiplet } from "./multiplets";
import { predictionToNucleusMultiplets } from "./carbonSpectrum";
import { bindNucleusToggle, loadNucleus, noPeaksText, nucleusLabel, renderNucleusTexts, saveNucleus, spectrumAxis, spectrumConditions, spectrumMinimumSpan, type Nucleus } from "./nucleus";
import { buildAreaOffer, loadBuildArea, loadFieldMhz, saveBuildArea, saveFieldMhz } from "./options";
import { createOptionsPanel } from "./optionsPanel";
import { createMarkPredictor, type MarkPredictor, type ModelStatus } from "./predictor";
import { isSolved, targetIdentity } from "./solved";
import { PAD_LEFT, PAD_RIGHT, ppmAtX, renderDualSpectra, spectrumGeometry, type Box, type SpectrumHits } from "./spectrumRenderer";
import {
  clampSpectrumWindow, fullSpectrumWindow, isFullSpectrumWindow, MIN_PINCH_DISTANCE_PX, panSpectrumWindow,
  pinchSpectrumWindow, revealSpectrumPoint, type SpectrumWindow
} from "./spectrumWindow";
import { StructureCard, type TextMeasure } from "./structureCard";
import { buildAreaStart, buildAreaUsable, suggestedStartFragment } from "./suggestedStart";
import { MAX_FILE_BYTES, MAX_FILE_CHARS, parseStructuresFile, problemEntryName, StructuresFileError, validateBeforeDeal, type StructuresBank } from "./structuresFile";
import { targetAssignments } from "./targetAssignments";
import { depictTarget } from "./targetDepiction";
import { createTutorial } from "./tutorial";
import { explainCarbonPeak, explainPeak } from "./peakExplanation";
import { createPeakPopover } from "./peakPopover";

export type GameMode = "draw" | "fragments";

/** Draw mode's hint while ChemDraft's editor is still loading (the toolbar is disabled meanwhile). */
export const EDITOR_LOADING_HINT = "Loading the drawing tools…";

export interface MarkGameOptions {
  /** Draw mode's canvas in its host (#draw-editor): ChemDraft's editor (createChemDraftSurface) on the page. */
  createDrawSurface: DrawSurfaceFactory;
  /** Replace the worker-backed predictor (tests). */
  createPredictor?: (onStatus: (status: ModelStatus) => void) => MarkPredictor;
  /** Milliseconds between the last edit and its prediction. */
  debounceMs?: number;
  /** Auto-dismiss the splash screen (on by default). */
  autoDismissSplash?: boolean;
  /** The platform for the page's browser-shortcut guard and fragment pointer (the browser's own, by default). */
  shortcutPlatform?: ShortcutPlatform;
  /**
   * The text of a structures.js beside the page, or null when there is none (his v17.7 auto-load; the page
   * passes fetchBankText). Without it nothing is auto-loaded. The signal aborts once the player skips the wait.
   */
  loadBankText?: (signal?: AbortSignal) => Promise<string | null>;
}

export interface MarkGame {
  readonly surface: DrawSurface;
  readonly assembly: FragmentAssembly;
  loadProblem(problemIdx: number, levelIdx?: number): void;
  setMode(mode: GameMode): void;
  dismissSplashScreen(): void;
  /** Re-read the drawing and repaint. */
  refresh(): void;
  /** Settles once the auto-load of ./structures.js has been tried (applied, refused or absent). */
  readonly bankLoaded: Promise<void>;
  /** Whether Fragments mode should show the build area now: chosen in the options panel and offered at this window (options.ts). */
  buildAreaWanted(): boolean;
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
  /** Mark's Ha, Hb, ... for each multiplet, from the predictor's atom refs (null: tied to no atom). */
  assignments: (PeakAssignment | null)[];
  /** Why no peak has a letter (targetAssignments.ts), or null. */
  assignmentNote: string | null;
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

/** His cubic ease-in-out. */
const easeInOutCubic = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

/** His v17.7 solved animation: the target merges onto the prediction, then the panel grows for the structure card. */
const MERGE_MS = 650;
const EXPAND_MS = 580;
/** His delay between filling the open valences with hydrogen fragments and the celebration. */
const AUTO_FILL_CELEBRATION_MS = 380;
/** On a solve, the student's predicted spectrum is shown on its own track this long before the target glides onto it. */
export const SOLVE_PREDICTION_BEAT_MS = 400;
/** On a solve, the glide waits at most this long for the student's prediction, then runs without it. */
export const SOLVE_PREDICTION_WAIT_MS = 2500;
/** His delay before the Next Problem button shows on the congratulations card. */
const NEXT_BUTTON_DELAY_MS = 450;
/** How long the first problem waits for ./structures.js before the built-in bank is dealt. */
const BANK_WAIT_MS = 5000;
/** At most this many bank notices are listed; the rest are counted. */
const BANK_NOTICE_LINES = 40;
/**
 * The dead end, shown from the first click on an open valence: no two open valences anywhere can be joined (each
 * pair is of different bond orders, on one atom, or on atoms already bonded), and neither Break a Bond nor Undo
 * frees anything (nothing is joined and there is nothing to undo), while the problem is not matched. Any valence
 * can be joined to any other, so this happens only in a deal that can never join (a custom bank's fragments).
 */
/** Told when a problem is dealt with a card its answer does not use. */
export const SPARE_CARD_NOTICE = "Not every card is needed for this molecule.";
export const DEAD_END_NOTICE = "None of these open bonds can be joined to another, and there is nothing to break or undo.";
/** The dead end in build mode, where every join is onto the piece in the build area. */
export const BUILD_AREA_DEAD_END_NOTICE = "None of these open bonds can be joined onto the piece in the build area, and there is nothing to break or undo.";
/** The predicted spectrum's hint in Fragments mode while there is no current piece (a fresh deal). */
export const JOIN_TO_PREDICT_TEXT = "Join fragments to see the predicted spectrum";
/**
 * The same hint on a deal where a card with no open valence (a finished structure) can be tapped to start
 * (assembly.ts makeCurrent): short enough for one line on a 360 px phone.
 */
export const TAP_FINISHED_TEXT = "Tap the finished structure or join fragments";
/** The same hint in build mode, where the green spectrum always shows the piece in the build area (no structure: bare hydrogens). */
export const BUILD_AREA_PREDICT_TEXT = "Join fragments onto the piece in the build area to see its spectrum";
/**
 * Dealing a problem may spend this long reading targets the loader had no time for (and skipping the ones
 * refused) before it deals the nearest problem already read instead, ms.
 */
const DEAL_READ_MS = 500;
/** The click notice's widest (20rem), and its distance from the edges of what it is set over, CSS px. */
const CLICK_NOTICE_MAX_WIDTH = 320;
const CLICK_NOTICE_INSET = 4;
const START_NOW_TEXT = "Start Now →";
const LOADING_PUZZLES_TEXT = "Loading puzzles… Skip →";

/**
 * His auto-load of ./structures.js beside the page, as a fetch (his <script src> could not read a JSON
 * bank): the file's text, or null when there is none. An error response, or an HTML page (a server that
 * answers every path with the page), counts as none; a network failure (a file:// page) rejects, and so
 * does a file whose Content-Length (bytes) is over MAX_FILE_BYTES, unread, or whose text is over
 * MAX_FILE_CHARS characters (StructuresFileError).
 */
export function fetchBankText(win: Window): (signal?: AbortSignal) => Promise<string | null> {
  return async signal => {
    const fetchImpl = (win as Window & { fetch?: typeof fetch }).fetch;
    if (typeof fetchImpl !== "function") return null;
    const url = new URL("./structures.js", win.document.baseURI).href;
    const response = await fetchImpl.call(win, url, { cache: "no-cache", ...(signal ? { signal } : {}) });
    if (!response.ok) return null;
    if ((response.headers.get("content-type") ?? "").includes("text/html")) return null;
    const length = Number(response.headers.get("content-length") ?? Number.NaN);
    if (Number.isFinite(length) && length > MAX_FILE_BYTES) {
      void response.body?.cancel().catch(() => undefined);
      throw new StructuresFileError(`structures.js is ${(length / 1e6).toFixed(1)} MB, larger than the ${MAX_FILE_BYTES / 1e6} MB a question bank file may be; it was not read`);
    }
    const text = await response.text();
    // A server that answers every path with the page itself has no structures.js.
    if (/^\s*</.test(text)) return null;
    if (text.length > MAX_FILE_CHARS) {
      throw new StructuresFileError(`structures.js has ${(text.length / 1e6).toFixed(1)} million characters, more than the ${MAX_FILE_CHARS / 1e6} million a question bank may have; it was not read`);
    }
    return text;
  };
}

const inBox = (box: Box, x: number, y: number) => x >= box.x && x <= box.x + box.w && y >= box.y && y <= box.y + box.h;

export function mountMarkGame(doc: Document, options: MarkGameOptions): MarkGame {
  const win = doc.defaultView ?? window;
  const shortcutPlatform = options.shortcutPlatform ?? detectShortcutPlatform();
  const $ = <T extends HTMLElement = HTMLElement>(id: string) => byId<T>(doc, id);
  const drawCanvas = $<HTMLCanvasElement>("draw-canvas");
  const fragmentCanvas = $<HTMLCanvasElement>("fragment-canvas");
  const fragmentViewport = $("fragment-viewport");
  const fragmentWorld = $("fragment-world");
  const fragmentOverlay = $<HTMLCanvasElement>("fragment-overlay");
  const fragmentLayer = new MoleculeLayer($("fragment-molecules"));
  const nmrCanvas = $<HTMLCanvasElement>("nmr-canvas");
  const structureCard = new StructureCard($("spectrum-structure"));
  const confettiCanvas = $<HTMLCanvasElement>("confetti-canvas");
  const spectrumPanel = $("spectrum-panel");
  // What Fragments mode's page layout places (fragmentLayout.ts).
  const workspace = $("workspace-container");
  const modeSwitch = $("mode-switch");
  const hudRight = $("hud-right");
  const congratsOverlay = $("congrats-overlay");
  const fragmentToolbar = $("fragment-toolbar");
  /** The click notice (refused join or break, dead end): floats over the page, outside the layout (see updateFragmentNotice). */
  const clickNotice = $("fragment-click-notice");
  const remainingFormulaCard = $("remaining-formula-card");
  const remainingFormulaHome = doc.createComment("remaining-formula-home");
  remainingFormulaCard.before(remainingFormulaHome);
  const bankNoticeElement = $("bank-notice");
  const bankNoticeHome = doc.createComment("bank-notice-home");
  bankNoticeElement.before(bankNoticeHome);
  const congratsHome = doc.createComment("congrats-home");
  congratsOverlay.before(congratsHome);
  const problemInfo = doc.querySelector<HTMLElement>(".hdr-problem-info")!;
  const LAID_OUT = [modeSwitch, hudRight, congratsOverlay, spectrumPanel, fragmentViewport, fragmentOverlay, fragmentCanvas, clickNotice];
  const debounceMs = options.debounceMs ?? 250;
  const landscapePhone = () => isLandscapePhoneSize(win.innerWidth, win.innerHeight);
  const uprightPhone = () => isUprightPhoneSize(win.innerWidth, win.innerHeight);
  const phone = () => isPhoneSize(win.innerWidth, win.innerHeight);
  function syncPhoneSurfaces(): void {
    const atomsSlot = $("spectrum-atoms-slot");
    if (phone()) {
      if (remainingFormulaCard.parentElement !== atomsSlot) atomsSlot.append(remainingFormulaCard);
    } else if (remainingFormulaCard.parentElement !== hudRight) remainingFormulaHome.after(remainingFormulaCard);
    const bankInSpectrum = uprightPhone() && shownMode() === "fragments";
    bankNoticeElement.classList.toggle("phone-spectrum-notice", bankInSpectrum);
    if (bankInSpectrum) {
      if (bankNoticeElement.parentElement !== spectrumPanel) spectrumPanel.append(bankNoticeElement);
    } else if (bankNoticeElement.parentElement !== hudRight) bankNoticeHome.after(bankNoticeElement);
    const solvedInHeader = landscapePhone() && !congratsOverlay.classList.contains("hidden");
    congratsOverlay.classList.toggle("header-solved", solvedInHeader);
    if (solvedInHeader) {
      if (congratsOverlay.parentElement !== problemInfo) problemInfo.append(congratsOverlay);
    } else if (congratsOverlay.parentElement !== workspace) congratsHome.after(congratsOverlay);
  }
  const cleanup: (() => void)[] = [];
  const listen = <K extends keyof WindowEventMap>(
    target: Window | HTMLElement, type: K | string, handler: (event: never) => void, opts?: AddEventListenerOptions
  ) => {
    target.addEventListener(type, handler as EventListener, opts);
    cleanup.push(() => target.removeEventListener(type, handler as EventListener, opts));
  };
  // First of all, before the drawing editor exists (its code loads after the page, deferredSurface.ts): the
  // browser's close, reload and new-window chords never discard the game, in either mode, from the start.
  cleanup.push(installGameBrowserGuard(win, shortcutPlatform));

  let levels: readonly MarkLevel[] = LEVELS;
  let defaultTimeSec = DEFAULT_PROBLEM_TIME_SEC;
  let gracePeriodSec = TIMER_GRACE_PERIOD_SEC;
  let currentLevelIndex = 0;
  let currentProblemIndex = 0;
  /** The game starts in Fragments mode (a problem with no fragments to deal falls back to Draw). */
  let mode: GameMode = "fragments";
  /** The game switched to Draw by itself because the problem had no fragments to deal (setMode). */
  let fellBackToDraw = false;
  /**
   * The mode whose page the tutorial shows for its step (previewMode), null when the page is the game's own
   * mode's. Shown only: `mode` stays the student's, and so do its structure, its carry and its score.
   */
  let previewedMode: GameMode | null = null;
  /** The mode whose page is shown. */
  const shownMode = (): GameMode => previewedMode ?? mode;
  let target!: TargetState;
  let hoverPpm: number | null = null;
  let isMatched = false;
  /**
   * Build mode, before the player's first action on the board: the build piece already is the answer, which nothing
   * scores meanwhile (evaluateMatchDiagnostics `waiting`). Set with every evaluation of the board.
   */
  let buildPieceIsAnswer = false;
  let isDebugMode = false;
  let nextButtonTimer: ReturnType<typeof setTimeout> | undefined;
  let overlayAnimId: number | null = null;
  let overlayAnimProgress = 0;
  /**
   * A solve's glide waiting for the student's prediction ("prediction", bounded by SOLVE_PREDICTION_WAIT_MS)
   * or showing it for a beat first ("beat"); null when no glide is waiting. Moved on where a prediction lands.
   */
  let glideWait: { phase: "prediction" | "beat"; timer: ReturnType<typeof setTimeout> } | null = null;
  let expandAnimProgress = 0;
  /** How far the spectrum panel has grown for the structure card (his expandedPanelH - basePanelH), CSS px. */
  let spectrumExpandPx = 0;
  let glowPulsePhase = 0;
  /** The target peak under the pointer once solved (his hoveredMultipletIdx). */
  let hoveredMultiplet: number | null = null;
  let peakHits: SpectrumHits["peaks"] = [];
  let selectedPeak: number | null = null;
  const peakPopover = createPeakPopover(doc, () => { selectedPeak = null; hoveredMultiplet = null; renderSpectra(); });
  cleanup.push(() => peakPopover.dispose());
  nmrCanvas.tabIndex = 0;
  nmrCanvas.style.touchAction = "none";
  nmrCanvas.setAttribute("aria-label", "Spectrum. After solving, use arrow keys to select a peak and Enter to explain it.");
  /** The celebration waiting for the hydrogens that filled the open valences to show (his 380 ms). */
  let celebrationDelay: ReturnType<typeof setTimeout> | undefined;
  /** A question bank was loaded from a file (the auto-load then never replaces it). */
  let bankChosen = false;
  /** ./structures.js is still being read: the first problem's clock waits for it (his boot order). */
  let bankPending = options.loadBankText !== undefined;
  /** The splash was dismissed while it was being read: dismiss once it has been. */
  let dismissWanted = false;
  /** Aborts the read of ./structures.js (Start Now while it is read, or the game is disposed). */
  const bankRead = new AbortController();
  /** The loaded bank's name and notices; a target refused when it comes to be dealt joins them. */
  let bankSource: string | null = null;
  let bankNotices: string[] = [];
  let disposed = false;

  let totalScore = 0;
  let timerEnabled = true;
  let splashDismissed = false;
  /** The magnet's ¹H field (options.ts): how both spectra are drawn, never what is predicted or scored. */
  let fieldMhz = loadFieldMhz(win);
  /** A redraw for a new field, one per animation frame however fast the slider moves. */
  let fieldRedrawId: number | null = null;
  /** The build area as the player chose it, kept while the window cannot show it (buildAreaWanted). */
  let buildAreaChosen = loadBuildArea(win);
  /** Chosen, and offered at the window's size now: read afresh on every call, so a resize is followed. */
  const buildAreaWanted = () => buildAreaChosen && buildAreaOffer(win) === "offered";
  // Before the tutorial and the game's own key listeners: a key in the panel reaches none of them. After the peak
  // explanation, whose Escape goes first while it is open.
  const optionsPanel = createOptionsPanel(doc, {
    fieldMhz: () => fieldMhz,
    onField: next => setFieldMhz(next),
    buildArea: () => buildAreaChosen,
    onBuildArea: on => {
      buildAreaChosen = on;
      saveBuildArea(win, on);
      followBuildArea();
    },
    buildAreaOffer: () => buildAreaOffer(win),
    layout: () => (landscapePhone() ? "sideways-phone" : uprightPhone() ? "upright-phone" : "desktop"),
    spectrum: () => spectrumPanel,
    canOpen: () => splashDismissed && !tutorialOpen
  });
  cleanup.push(() => optionsPanel.dispose());
  let tutorialOpen = false;
  const tutorial = createTutorial(doc, open => {
    tutorialOpen = open;
    if (open) optionsPanel.close();
    syncTimerToMode();
  }, shortcutPlatform, {
    // The tutorial shows Draw's page and Fragments' page on the steps about their toolbars: shown only, so
    // nothing is carried, dealt work is kept and nothing is scored again; closing it shows the game's mode.
    preview: previewMode,
    // The Fragments step describes the board on screen: today's, or the build area's.
    buildArea: () => assembly.buildAnchor !== null
  });
  cleanup.push(() => tutorial.dispose());
  let problemTimeLimitSec = 0;
  let graceRemainingSec = gracePeriodSec;
  /** Problems scored this session, keyed by target and name so reloading the same bank keeps their earlier scores. */
  const earnedProblems = new Map<string, number>();
  const problemScoreKey = (problem: MarkProblem) => JSON.stringify([problem.smiles, problem.name]);
  let timeRemainingSec = 0;
  let isTimeExpired = false;
  let timerIntervalId: ReturnType<typeof setInterval> | null = null;
  let timerLastTickMs = 0;

  // The drawing (the document on ChemDraft's canvas) and its chemistry, read again after every edit.
  const surface = options.createDrawSurface($("draw-editor"));
  let drawnRead: ReadMolecule = readDrawing(surface.document);
  let drawnMolecule: OCL.Molecule = drawnRead.molecule;
  let drawnChiral = new Set<number>();
  let predicted: MarkMultiplet[] = [];
  let liveState: PredictionState = "empty";
  let liveRevision = 0;
  let liveAbort: AbortController | undefined;
  let liveTimer: ReturnType<typeof setTimeout> | undefined;
  /** What the shown (or pending) live prediction was asked for: mode, nucleus and the structure's atom ids. */
  let liveKey = "";
  let targetAbort: AbortController | undefined;
  /** The nucleus both spectra show (the ¹H | ¹³C toggle, nucleus.ts), remembered between visits. */
  let nucleus: Nucleus = loadNucleus(win);
  /** The congratulations card's subtitle for a nucleus (the ¹H | ¹³C toggle rewrites it while the card is up). */
  let congratsSubtitle: ((shown: Nucleus) => string) | null = null;
  let spectrumWindow: SpectrumWindow = fullSpectrumWindow(spectrumAxis(nucleus));
  const spectrumResetButton = $<HTMLButtonElement>("spectrum-reset");
  const minimumSpectrumSpan = () => spectrumMinimumSpan(nucleus, fieldMhz);
  const setSpectrumWindow = (next: SpectrumWindow) => {
    spectrumWindow = clampSpectrumWindow(next, spectrumAxis(nucleus), minimumSpectrumSpan());
  };
  const spectrumSolveLocked = () => isMatched &&
    (glideWait !== null || overlayAnimProgress < 1 || expandAnimProgress < 1);
  function resetSpectrumWindow(): void {
    spectrumWindow = fullSpectrumWindow(spectrumAxis(nucleus));
    clearSpectrumGesture();
  }

  // Fragments mode (his v7 page): the assembly and its pointer state.
  const assembly = new FragmentAssembly();
  // Fragments -> Draw: the Fragments structure taken along onto an empty Draw page (fragmentCarry.ts).
  // The spectrum panel lies over Draw's canvas: the carried structure is centred clear of it (viewCentre).
  spectrumPanel.setAttribute(DRAW_COVER_ATTRIBUTE, "");
  // Only a structure the player has built is carried: the current piece, once it holds a join. A card as dealt
  // (Fragments is the starting mode) is not drawn on Draw's page, nor a build piece before the player's first action
  // on the board (assembly.ts awaitingFirstAction), which Draw would score.
  const fragmentCarry = createFragmentCarry(doc, {
    surface, structure: () => (assembly.currentHasJoin() && !assembly.awaitingFirstAction ? assembly.structureGraph() : null)
  });
  cleanup.push(() => fragmentCarry.dispose());
  let assemblyProblem: MarkProblem | null = null;
  /** Why the current problem has no fragments to assemble (shown in Fragments mode), or null. */
  let fragmentNotice: string | null = null;
  /** That the current problem's fragments wrote stereo marks, which were ignored (shown while nothing else is), or null. */
  let fragmentInfo: string | null = null;
  /** That the current deal holds a card its answer does not use (fragmentCheck.ts dealHasSpareCard), or null; set when dealt, shown beside fragmentInfo. */
  let spareCardNotice: string | null = null;
  /** That the last page layout left spareCardNotice out (a short sideways phone, to keep the board's size); decided afresh by every layout. */
  let spareCardHidden = false;
  /**
   * The click notice: why the player's last action in Fragments mode did nothing (a refused join or break, a dead
   * end), or null. One rule keeps it from going stale: it lives until
   * the player's next action. Any press on the page, a click on a control, Escape, Ctrl/Cmd+Z, a key on a select,
   * or Enter/Space on a button or checkbox clears it before the action's own handler runs (capture-phase listeners,
   * see clearClickNotice), as do setMode
   * and loadProblem; the action may then set a new one (showClickNotice). Hovering never clears it. Never kept
   * while the problem is matched.
   * Separate from assembly.notice, which also carries a deal-time notice: a refusal is copied in right after it.
   */
  let clickNoticeText: string | null = null;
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
  /**
   * Set by Undo and by a new viewport size: the next drawing of the fragment world, once it is sized, scrolls the
   * current piece wholly into view (revealCurrentPiece), as a join or a break does.
   */
  let revealPending = false;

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

  /** The page's drawing as the predictor and the answer check read it: Draw mode's page, or the current piece with its open valences as H (structureGraph; empty while there is none). */
  const readActive = (): ReadMolecule => mode === "draw"
    ? readDrawing(surface.document)
    : readAssembledGraph(assembly.structureGraph());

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
    const requested = nucleus;
    current.state = "pending";
    predictor.predict({ format: "smiles", value: current.problem.smiles }, [], controller.signal, requested).then(prediction => {
      if (controller.signal.aborted || current !== target || requested !== nucleus) return;
      // The predictor's atom refs number its own reading of the SMILES: they are only put on the answer's
      // atoms once its readback and ChemDraft's depiction are both verified to be the game's reading of the
      // target, atom for atom (targetAssignments.ts); otherwise no peak gets a letter.
      const count = current.molecule.getAllAtoms();
      current.multiplets = predictionToNucleusMultiplets(prediction.result, Array.from({ length: count }, (_, atom) => String(atom)), requested);
      const gated = targetAssignments(prediction.result, current.multiplets, current.molecule, depictTarget(current.problem.smiles), requested);
      current.assignments = gated.assignments;
      current.assignmentNote = gated.note;
      current.state = "ready";
      afterPrediction();
    }, () => {
      if (controller.signal.aborted || current !== target || requested !== nucleus) return;
      current.multiplets = [];
      current.assignments = [];
      current.assignmentNote = null;
      current.state = "failed";
      afterPrediction();
    });
  }

  /**
   * Predict the current drawing after the debounce; a later edit supersedes it. `sameAnswer`: the drawing is
   * still the solved answer it was, so a prediction asked for (or landed) for the same atoms in the same mode
   * and nucleus is left as it is: neither aborted nor asked again (moving the solved drawing, a resize).
   */
  function scheduleLivePrediction(delay = debounceMs, sameAnswer = false): void {
    if (sameAnswer && drawnRead.structure && (liveState === "ready" || liveState === "pending")
      && JSON.stringify([mode, nucleus, drawnRead.atomIds]) === liveKey) return;
    liveAbort?.abort();
    liveAbort = undefined;
    if (liveTimer !== undefined) clearTimeout(liveTimer);
    const revision = ++liveRevision;
    if (drawnRead.status === "empty" || buildPieceWithheld()) {
      predicted = [];
      liveState = "empty";
      liveKey = "";
      return;
    }
    if (!drawnRead.structure) {
      // Not something the predictor can be given unchanged (readGameDrawing's lossy decline).
      predicted = [];
      liveState = "failed";
      liveKey = "";
      return;
    }
    const structure = drawnRead.structure;
    // Structure atom indices, so the multiplets point back at the drawing (drawnRead.atomIds).
    const atomIds = drawnRead.atomIds.map((_, index) => String(index));
    const requested = nucleus;
    liveKey = JSON.stringify([mode, requested, drawnRead.atomIds]);
    // The previous peaks belong to the previous drawing (their atom indices to its structure): drop them
    // now, so they are neither shown nor mapped onto this drawing while its own prediction is pending.
    predicted = [];
    liveState = "pending";
    // A solve's glide in its beat waits for this prediction instead (a mode switch, the model loading).
    syncGlideWait();
    liveTimer = setTimeout(() => {
      liveTimer = undefined;
      const controller = new AbortController();
      liveAbort = controller;
      predictor.predict(structure, atomIds, controller.signal, requested).then(prediction => {
        if (controller.signal.aborted || revision !== liveRevision || requested !== nucleus) return;
        predicted = predictionToNucleusMultiplets(prediction.result, prediction.atomIds, requested);
        liveState = "ready";
        afterPrediction();
      }, () => {
        if (controller.signal.aborted || revision !== liveRevision || requested !== nucleus) return;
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
    syncGlideWait();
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
    const document: ChemDraftDocument | undefined = mode === "draw" ? surface.document : assembly.document;
    for (const molecule of document ? pageMolecules(document) : []) {
      for (const atom of molecule.atoms) {
        const point = mode === "draw" ? surface.pageToHost(atom) : assembly.toCanvas(atom);
        if (point) positions.set(combinedAtomId(molecule.id, atom.id), point);
      }
    }
    return [...indices].flatMap(index => {
      const point = positions.get(drawnRead.atomIds[index] ?? "");
      return point ? [point] : [];
    });
  }

  function renderDrawing(): void {
    if (shownMode() === "fragments") {
      const state = { selectedPort, hoverPort, breakBondMode, hoverJoinedBond, problemSolved: isMatched, buildPieceIsAnswer };
      // The world fills the viewport's client area (inside any scrollbars) and grows to hold every cluster.
      const view = fragmentView();
      const world = assembly.worldSize({
        ...view, width: fragmentViewport.clientWidth || view.width, height: fragmentViewport.clientHeight || view.height
      });
      fragmentWorld.style.width = `${world.width}px`;
      fragmentWorld.style.height = `${world.height}px`;
      if (revealPending) {
        revealPending = false;
        revealCurrentPiece();
      }
      const scroll = { x: fragmentViewport.scrollLeft, y: fragmentViewport.scrollTop };
      renderFragmentCanvas(fragmentCanvas, assembly, state, {
        viewport: fragmentPage?.viewport ?? { minX: 0, minY: 0, maxX: 0, maxY: 0 },
        clientWidth: fragmentViewport.clientWidth, clientHeight: fragmentViewport.clientHeight, scroll
      });
      fragmentLayer.render(assembly.document, world.width, world.height, { zoom: assembly.zoom, openValenceBondIds: assembly.openValenceBondIds() });
      describeBoard();
      renderFragmentOverlay(fragmentOverlay, assembly, state, scroll);
      placeClickNotice();
      return;
    }
    if (mode !== "draw") {
      // The tutorial shows Draw's page in Fragments mode: the backdrop of Draw's drawing, without the marks
      // of a structure that is read only in Draw mode.
      renderDrawBackdrop(drawCanvas, readDrawing(surface.document).status === "empty", { chiralCenters: [], diastereotopic: [] },
        phone() ? 0 : spectrumPanel.offsetHeight, { coarsePointer: hasCoarsePrimaryPointer(win) });
      return;
    }
    renderDrawBackdrop(drawCanvas, drawnRead.status === "empty", {
      chiralCenters: structureAtomPositions(drawnChiral), diastereotopic: structureAtomPositions(diastereotopicAtoms())
    }, phone() ? 0 : spectrumPanel.offsetHeight, { coarsePointer: hasCoarsePrimaryPointer(win) });
  }

  /**
   * The board's accessible name in build mode, which the canvas draws for the eye: the two zones and the line under the
   * build area's title. Today's board has none.
   */
  function describeBoard(): void {
    if (assembly.buildAnchor === null) {
      fragmentViewport.removeAttribute("role");
      fragmentViewport.removeAttribute("aria-label");
      return;
    }
    const line = boardBuildAreaLine(assembly, { solved: isMatched, buildPieceIsAnswer });
    fragmentViewport.setAttribute("role", "group");
    fragmentViewport.setAttribute("aria-label", `Fragments on the left; the build area on the right holds the piece you build.${line ? ` ${line}` : ""}`);
  }

  /**
   * Build mode before the player's first action: a build piece with no join in it is not predicted (as today's board
   * predicts nothing before a join), though it is read and checked as ever (evaluateMatchDiagnostics).
   */
  function buildPieceWithheld(): boolean {
    return mode === "fragments" && assembly.buildAnchor !== null && assembly.awaitingFirstAction && !assembly.currentHasJoin();
  }

  function predictedEmptyText(): string {
    if (liveState === "failed") return "No ChemDraft prediction for this structure (check valences)";
    if (liveState === "pending") return `Predicting ${nucleusLabel(nucleus)} NMR...`;
    // A finished prediction with no lines of this nucleus (water on ¹³C): said so, not taken for an empty canvas.
    if (liveState === "ready") return noPeaksText(nucleus, elementCounts(drawnMolecule), mode === "draw" ? "your drawing" : "your assembly");
    if (mode === "draw") return `Draw a molecule above to see live ${nucleusLabel(nucleus)} NMR prediction`;
    // A build piece that already is the answer may leave nothing to join: the tap is asked for instead.
    if (buildPieceWithheld()) return buildPieceIsAnswer ? BUILD_AREA_CHECK_PROMPT : JOIN_TO_PREDICT_TEXT;
    if (assembly.buildAnchor !== null) return BUILD_AREA_PREDICT_TEXT;
    // A finished card can start the prediction with a tap, before any join (assembly.ts makeCurrent).
    const finished = assembly.current === null && assembly.fragments.some(fragment => assembly.closedPiece(fragment.id));
    return finished ? TAP_FINISHED_TEXT : JOIN_TO_PREDICT_TEXT;
  }

  function targetEmptyText(): string {
    if (target?.state === "failed") return "Target spectrum unavailable";
    // Predicted, with no lines of this nucleus (a carbon-free target on ¹³C): said so, not left "loading".
    if (target?.state === "ready") return noPeaksText(nucleus, target.counts, "the target");
    return "Loading target spectrum...";
  }

  /**
   * The ¹H | ¹³C toggle: both spectra switch to `next` at once. The other nucleus's peaks are dropped now,
   * never drawn on this nucleus's axis, and both spectra are asked again for it (stale answers for the
   * other nucleus are ignored where they land). The drawing, the assembly, the timer, the score and a
   * solved problem are not touched: the answer check is the structure's identity, whatever the nucleus.
   */
  function setNucleus(next: Nucleus): void {
    peakPopover.close();
    selectedPeak = null;
    nucleus = next;
    resetSpectrumWindow();
    saveNucleus(win, next);
    renderNucleusTexts(doc, next, fieldMhz);
    // A hover ppm belongs to the other axis: the next pointer move reads this one.
    if (hoverPpm !== null) $("hover-ppm-readout").textContent = "Hover spectrum for δ (ppm)";
    hoverPpm = null;
    hoveredMultiplet = null;
    // The congratulations card, if it is up, names the nucleus on screen.
    if (congratsSubtitle && !congratsOverlay.classList.contains("hidden")) $("congrats-subtitle").textContent = congratsSubtitle(next);
    scheduleLivePrediction(0);
    if (!target) return renderSpectra();
    target.multiplets = [];
    target.assignments = [];
    target.assignmentNote = null;
    predictTarget();
    afterPrediction();
  }

  /**
   * The options panel's field strength: both spectra are drawn again at `next` from the multiplets they hold (the
   * renderer rebuilds their sticks at the field it is given, so a prediction landing meanwhile is drawn at it too).
   * Nothing is predicted again, and the drawing, the assembly, the timer, the score, a solved problem, the zoom
   * window (narrowed only to the new closest zoom), the hover and the peak labels stay as they are.
   */
  function setFieldMhz(next: number): void {
    if (next === fieldMhz) return;
    fieldMhz = next;
    saveFieldMhz(win, next);
    renderNucleusTexts(doc, nucleus, next);
    setSpectrumWindow(spectrumWindow);
    $("spectrum-conditions").textContent = spectrumConditions(nucleus, spectrumWindow, next);
    if (fieldRedrawId !== null) return;
    fieldRedrawId = win.requestAnimationFrame(() => {
      fieldRedrawId = null;
      if (!disposed) renderSpectra();
    });
  }

  /** Whether the solved spectrum shows the answer's assignments (pills and structure card). */
  function showsAssignments(): boolean {
    return isMatched && !!target && target.state === "ready";
  }

  function renderSpectra(): void {
    const cardDrawn = renderStructureCard();
    const zoomed = !isFullSpectrumWindow(spectrumWindow, spectrumAxis(nucleus));
    const resetWasHidden = spectrumResetButton.classList.contains("hidden");
    spectrumResetButton.classList.toggle("hidden", !zoomed);
    $("spectrum-conditions").textContent = spectrumConditions(nucleus, spectrumWindow, fieldMhz);
    if (zoomed) {
      if (spectrumTouches.size === 0 || resetWasHidden) {
        const span = spectrumWindow.ppmMax - spectrumWindow.ppmMin;
        const edgePeaks = (high: boolean) => [...(target?.multiplets ?? []), ...predicted].filter(multiplet =>
          multiplet.shift >= spectrumWindow.ppmMin && multiplet.shift <= spectrumWindow.ppmMax && (high
            ? multiplet.shift >= spectrumWindow.ppmMax - span * 0.22
            : multiplet.shift <= spectrumWindow.ppmMin + span * 0.22)).length;
        const left = edgePeaks(true) < edgePeaks(false);
        spectrumResetButton.style.left = left ? "6px" : "";
        spectrumResetButton.style.right = left ? "" : "6px";
      }
      spectrumResetButton.style.top = cardDrawn ? "" : "6px";
      spectrumResetButton.style.bottom = cardDrawn ? "28px" : "";
    }
    const hits = renderDualSpectra(nmrCanvas, {
      nucleus,
      fieldMhz,
      axisWindow: spectrumWindow,
      target: target?.multiplets ?? [],
      predicted,
      targetEmptyText: targetEmptyText(),
      predictedEmptyText: predictedEmptyText(),
      overlayAnimProgress,
      glowPulsePhase,
      hoverPpm,
      sharedAxis: phone(),
      expandAnimProgress,
      structureCardDrawn: cardDrawn,
      ...(showsAssignments() ? { assignments: target.assignments, hoveredMultiplet } : {})
    });
    peakHits = hits.peaks;
  }

  /** Text widths from the spectrum canvas's own font metrics (the card's pills), or the card's guess without a canvas. */
  const measureText: TextMeasure | undefined = (() => {
    const context = nmrCanvas.getContext("2d");
    if (!context || typeof context.measureText !== "function") return undefined;
    return (text: string, font: string) => {
      context.save();
      context.font = font;
      const width = context.measureText(text).width;
      context.restore();
      return width;
    };
  })();

  /** His drawAssignedStructureOnSpectrum, fading in once the panel starts to grow. */
  function renderStructureCard(): boolean {
    const rect = nmrCanvas.getBoundingClientRect();
    if (!showsAssignments() || expandAnimProgress <= 0.12 || rect.width === 0 || rect.height === 0) {
      structureCard.hide();
      return false;
    }
    return structureCard.show({
      width: rect.width, height: rect.height, midY: spectrumGeometry(rect.width, rect.height, expandAnimProgress).midY,
      padLeft: PAD_LEFT, padRight: PAD_RIGHT, name: target.problem.name, nucleus, depiction: depictTarget(target.problem.smiles),
      multiplets: target.multiplets, assignments: target.assignments, note: target.assignmentNote, hovered: hoveredMultiplet,
      coarsePointer: hasCoarsePrimaryPointer(win), measure: measureText
    }, Math.min(1, (expandAnimProgress - 0.12) / 0.65)) !== null;
  }

  function updateRemainingFormulaHUD(): void {
    const targetCounts = target.counts;
    // The tutorial's preview of Draw's page counts Draw's canvas, not the assembly the game reads.
    const counted = shownMode() === "draw" && mode !== "draw" ? readDrawing(surface.document).molecule : drawnMolecule;
    const drawnCounts = elementCounts(counted);
    const remainingParts: string[] = [];
    const excessWarnings: string[] = [];
    const excessParts: string[] = [];
    for (const el of hillOrder([...Object.keys(targetCounts), ...Object.keys(drawnCounts)])) {
      const diff = (targetCounts[el] || 0) - (drawnCounts[el] || 0);
      if (diff > 0) {
        remainingParts.push(`${el}${diff > 1 ? diff : ""}`);
      } else if (diff < 0) {
        const overBy = Math.abs(diff);
        excessWarnings.push(overBy > 1 ? `Used too much ${el} (+${overBy})` : `Used too much ${el}`);
        excessParts.push(`${el} +${overBy}`);
      }
    }
    const cardEl = $("remaining-formula-card");
    const formulaEl = $("remaining-formula-display");
    const warningEl = $("excess-atoms-warning");
    let accessibleName: string;
    if (excessWarnings.length > 0) {
      cardEl.className = "bg-rose-50/95 backdrop-blur-md border border-rose-300 rounded-2xl px-4 py-2 shadow-md shadow-rose-200/40 flex flex-col items-end transition-colors";
      formulaEl.textContent = phone() ? excessParts.join(" ") : remainingParts.length > 0 ? remainingParts.join(" ") : "0 left";
      formulaEl.className = "font-mono-code text-xl sm:text-2xl font-bold tracking-tight text-rose-700";
      warningEl.textContent = excessWarnings.join(" • ");
      warningEl.classList.remove("hidden");
      accessibleName = [excessWarnings.join(" • "), remainingParts.length > 0 ? `Atoms remaining: ${remainingParts.join(" ")}` : ""].filter(Boolean).join("; ");
    } else if (remainingParts.length === 0) {
      cardEl.className = "bg-emerald-50/95 backdrop-blur-md border border-emerald-300 rounded-2xl px-4 py-2 shadow-md shadow-emerald-200/40 flex flex-col items-end transition-colors";
      formulaEl.textContent = phone() ? "✓" : "All atoms placed ✓";
      formulaEl.className = "font-mono-code text-lg sm:text-xl font-bold tracking-tight text-emerald-700";
      warningEl.classList.add("hidden");
      accessibleName = "All atoms placed";
    } else {
      cardEl.className = "bg-white/95 backdrop-blur-md border border-slate-200/90 rounded-2xl px-4 py-2 shadow-md shadow-slate-200/50 flex flex-col items-end transition-colors";
      formulaEl.textContent = remainingParts.join(" ");
      formulaEl.className = "font-mono-code text-xl sm:text-2xl font-bold tracking-tight text-blue-700";
      warningEl.classList.add("hidden");
      accessibleName = `Atoms remaining: ${remainingParts.join(" ")}`;
    }
    cardEl.setAttribute("aria-label", accessibleName);
    cardEl.title = accessibleName;
    // His v7 page has no atoms-remaining card.
    cardEl.classList.toggle("hidden", shownMode() === "fragments");
  }

  function updateStereoBadge(): void {
    const stereoBadge = $("stereo-badge");
    if (mode === "draw" && (drawnChiral.size > 0 || predicted.some(m => m.isDiastereotopic))) {
      stereoBadge.classList.remove("hidden");
      const [long, short] = nucleus === "13C"
        ? ["Chiral centre in the drawing", "Chiral centre"]
        : ["Chiral / Diastereotopic ¹H splitting active", "Chiral / diastereotopic"];
      // Phones show the short text as a one-line pill (markup.ts); the title keeps the whole of it.
      if (stereoBadge.title !== long) {
        const longText = doc.createElement("span");
        longText.className = "stereo-long";
        longText.textContent = long;
        const shortText = doc.createElement("span");
        shortText.className = "stereo-short";
        shortText.textContent = short;
        stereoBadge.replaceChildren(longText, shortText);
        stereoBadge.title = long;
      }
    } else {
      stereoBadge.classList.add("hidden");
    }
  }

  /* ------------------------------------------------------------------ */
  /* Match diagnostics and debug panel                                   */
  /* ------------------------------------------------------------------ */
  /**
   * Whether the structure read solves the problem, and why not. In build mode, until the player's first action on the
   * board (assembly.ts awaitingFirstAction), no match is scored: a build piece that already is the answer is
   * `waiting` instead, for a tap (BUILD_AREA_CHECK_PROMPT).
   */
  function evaluateMatchDiagnostics(forMode: GameMode = mode, read: ReadMolecule = drawnRead): { matched: boolean; reason: string; waiting?: boolean } {
    // Nothing is current, so nothing is checked, until the first join, even when one card alone is the target;
    // a card with no open valence (a finished structure) is checked once it is tapped or dragged (assembly.ts `current`).
    if (forMode === "fragments" && assembly.current === null) {
      const finished = assembly.fragments.some(fragment => assembly.closedPiece(fragment.id));
      return {
        matched: false,
        reason: finished ? "Tap the finished structure, or join two open bonds, to start"
          : assembly.fragments.length === 1 ? "Join two open bonds to start" : "Join two fragments to start"
      };
    }
    if (read.status === "empty") return { matched: false, reason: "Canvas is empty" };
    if (!read.structure) return { matched: false, reason: read.message ?? "This drawing cannot be read" };
    const drawnFormula = formulaFromCounts(elementCounts(read.molecule));
    if (forMode === "fragments") {
      // His v7 wording; solved still means the same identity, not a spectrum comparison.
      if (drawnFormula !== target.formula) {
        return { matched: false, reason: `Formula mismatch (Target ${target.formula} vs Assembled ${drawnFormula})` };
      }
      if (!isSolved(target.problem.smiles, read.structure)) return { matched: false, reason: "Same formula, different structure" };
      if (assembly.awaitingFirstAction) return { matched: false, reason: BUILD_AREA_CHECK_PROMPT, waiting: true };
      const unusedCount = assembly.unusedFragments();
      const suffix = unusedCount > 0 ? ` (${unusedCount} distractor fragment${unusedCount > 1 ? "s" : ""} unused)` : "";
      return { matched: true, reason: `100% Match!${suffix}` };
    }
    if (drawnFormula !== target.formula) {
      return { matched: false, reason: `Formula mismatch (${drawnFormula} ≠ ${target.formula})` };
    }
    if (isSolved(target.problem.smiles, read.structure)) return { matched: true, reason: "100% Match!" };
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
  /* Leaving the page                                                    */
  /* ------------------------------------------------------------------ */
  // A page cannot cancel the browser's close-tab and close-window chords (Cmd/Ctrl+W, Ctrl+F4, Cmd+Q), nor
  // its new-tab and new-window ones: installGameBrowserGuard cancels only what a page can (reload, save,
  // print, …). So while a puzzle is in progress, with a drawing or a fragment join on it, leaving asks first
  // (the browser's own "Leave site?" prompt). Nothing to lose, nothing asked: the handler is registered only
  // then, so an untouched or solved puzzle closes at once and the page stays eligible for the back/forward cache.
  let leaveGuardInstalled = false;
  const askBeforeLeaving = (event: BeforeUnloadEvent) => {
    event.preventDefault();
    // Older browsers show the prompt only for a returnValue.
    event.returnValue = "";
  };
  function puzzleInProgress(): boolean {
    if (isMatched) return false;
    const drawn = surface.document !== undefined && pageMolecules(surface.document).length > 0;
    return drawn || assembly.hasJoinedBonds();
  }
  function syncLeaveGuard(): void {
    const wanted = !disposed && puzzleInProgress();
    if (wanted === leaveGuardInstalled) return;
    leaveGuardInstalled = wanted;
    if (wanted) win.addEventListener("beforeunload", askBeforeLeaving);
    else win.removeEventListener("beforeunload", askBeforeLeaving);
  }
  cleanup.push(() => {
    leaveGuardInstalled = false;
    win.removeEventListener("beforeunload", askBeforeLeaving);
  });

  /* ------------------------------------------------------------------ */
  /* State synchronisation                                               */
  /* ------------------------------------------------------------------ */
  function readCurrent(): void {
    drawnRead = readActive();
    drawnMolecule = drawnRead.molecule;
    drawnChiral = stereoCenters(drawnMolecule);
  }

  function timeUpText(solveFor500: boolean): string {
    if (earnedProblems.has(problemScoreKey(target.problem))) return "Time's Up (already scored)";
    return solveFor500 ? "Time's Up (Solve for 500 pts)" : "Time's Up (500 pts)";
  }

  /** The match pill's text, and its title and accessible name (`label`: the whole of a shortened text). */
  function setMatchText(text: string, label = text): void {
    $("match-text").textContent = text;
    $("match-text").title = label;
    $("match-pill").setAttribute("aria-label", label);
  }

  function recomputeAndRenderAll(): void {
    if (disposed) return;
    // A board left in the other mode while the problem was solved, or during a drag, follows the setting once it may.
    switchBoardToSetting();
    readCurrent();
    let diag = evaluateMatchDiagnostics();
    // His v17.7: a matched assembly with hydrogen fragments to spare gets them on its open valences, so the
    // answer is drawn with its hydrogens (the structure is the same: an open valence already counts as H).
    const filledHydrogens = diag.matched && mode === "fragments" && assembly.fillOpenValencesWithHydrogens(fragmentView());
    if (filledHydrogens) {
      readCurrent();
      diag = evaluateMatchDiagnostics();
    }
    buildPieceIsAnswer = !!diag.waiting;
    // A new solve asks for its prediction at once (the glide waits for it); a drawing still solved keeps its peaks.
    scheduleLivePrediction(diag.matched && !isMatched ? 0 : debounceMs, diag.matched && isMatched);

    setFormula($("drawn-formula"), formulaFromCounts(elementCounts(drawnMolecule)));
    updateRemainingFormulaHUD();
    updateStereoBadge();

    updateDebugPanel(diag);
    const matchPill = $("match-pill");
    const matchDot = $("match-dot");
    if (diag.matched) {
      matchPill.className = mode === "fragments"
        ? "flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200 transition-colors"
        : "flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold bg-emerald-50 text-emerald-700 border border-emerald-300 transition-colors";
      matchDot.className = "w-2 h-2 rounded-full bg-emerald-500 animate-ping";
      setMatchText(mode === "fragments" ? "Spectrum Matched!" : "Matched!");
      if (!isMatched) {
        resetSpectrumWindow();
        isMatched = true;
        // Scored now, with the time left now: leaving before the celebration shows loses nothing.
        const breakdown = awardMatchPoints();
        if (filledHydrogens) {
          // His order: the clock stops now, the celebration follows once the hydrogens are drawn.
          clearTimeout(celebrationDelay);
          celebrationDelay = setTimeout(() => {
            celebrationDelay = undefined;
            if (isMatched && !disposed) showMatchCelebration(breakdown);
          }, AUTO_FILL_CELEBRATION_MS);
        } else {
          showMatchCelebration(breakdown);
        }
      }
    } else {
      isMatched = false;
      hideMatchCelebration();
      // A solve stopped the countdown; it resumes once the problem is unsolved again (edit, Undo, Reset,
      // mode switch). runTimer leaves it stopped when the timer is off or this problem's time is up.
      if (timerMayRun() && timerIntervalId === null) runTimer();
      if (diag.waiting) {
        // The build piece already is the answer: a tap on it scores it.
        matchPill.className = "flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium bg-indigo-50 text-indigo-700 border border-indigo-200 transition-colors";
        matchDot.className = "w-2 h-2 rounded-full bg-blue-500";
        setMatchText(BUILD_AREA_CHECK_PILL, BUILD_AREA_CHECK_PROMPT);
      } else if (isTimeExpired) {
        matchPill.className = "flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium bg-amber-50 text-amber-700 border border-amber-300 transition-colors";
        matchDot.className = "w-2 h-2 rounded-full bg-amber-500";
        setMatchText(timeUpText(false));
      } else {
        matchPill.className = "flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium bg-slate-100 text-slate-600 border border-slate-200 transition-colors";
        matchDot.className = "w-2 h-2 rounded-full bg-slate-400";
        setMatchText(mode === "draw" && drawnRead.status === "empty" ? "Ready" : "In Progress");
      }
    }
    updateTimerDisplay();
    updateFragmentNotice();
    renderDrawing();
    renderSpectra();
    syncLeaveGuard();
  }

  function setFragmentDealNotice(includeSpare: boolean): boolean {
    const fragments = shownMode() === "fragments";
    const notice = $("fragment-notice");
    // Why there are no fragments, or what the deal itself did: part of the page layout, which reserves room for it
    // beside or above the fragments (the notices column).
    const dealText = fragments ? fragmentNotice ?? ([fragmentInfo, includeSpare ? spareCardNotice : null].filter(line => line !== null).join(" ") || null) : null;
    const dealChanged = notice.textContent !== (dealText ?? "") || notice.classList.contains("hidden") !== (dealText === null);
    notice.textContent = dealText ?? "";
    notice.classList.toggle("hidden", dealText === null);
    return dealChanged;
  }

  function updateFragmentNotice(): void {
    const fragments = shownMode() === "fragments";
    const dealChanged = setFragmentDealNotice(!spareCardHidden);
    // Why the player's last action did nothing (clickNoticeText). It answers an action, so it takes no part in the
    // page layout: appearing, changing or clearing never moves, rescales or re-deals a card.
    if (isMatched) clickNoticeText = null;
    const clickText = fragments && fragmentNotice === null ? clickNoticeText : null;
    clickNotice.textContent = clickText ?? "";
    clickNotice.classList.toggle("hidden", clickText === null);
    placeClickNotice();
    if (dealChanged) relayoutFragments();
  }

  /**
   * Float the click notice where it hides nothing the player is working with. One list of candidate places, each
   * kept wholly inside the part of the workspace seen now (a short window scrolls it), and one rule to pick:
   * the first of the list with the best (rank, valences covered, cards covered).
   *   rank 0: in the fragment viewport's client area (inside any scrollbars), at its top, else its bottom, as
   *           wide as its text, covering no card (every cluster's card as drawn, scroll included, and in build mode
   *           the build area's title strip; only what the viewport shows counts) and no open valence (with the
   *           reach of a click on it: any valence can be joined to any other, so every one counts);
   *   rank 1: over the top of the spectrum panel, just below or beside the viewport (as wide as 20rem and the
   *           panel allow), where no card or valence can be, when seen whole there; where it would be pushed over
   *           the viewport it is not a place at all;
   *   rank 2: any other place: the viewport's top or bottom, the top or the bottom of what is seen, pulled into
   *           view; the fewest open valences covered (by the part of their click reach the viewport shows), then
   *           the fewest cards.
   * It never moves a card or the viewport, and never takes a click (pointer-events: none). Called again whenever
   * the fragments are drawn or the workspace scrolls, so nothing slides under it. A press clears it, and the end of a
   * drag may raise a new one.
   */
  function placeClickNotice(): void {
    const page = fragmentPage;
    if (!page || clickNotice.classList.contains("hidden")) return;
    const layout = page.viewport;
    // The world has already been resized: place the notice in the client area, inside any scrollbars.
    const view = {
      ...layout,
      maxX: layout.minX + (fragmentViewport.clientWidth || layout.maxX - layout.minX),
      maxY: layout.minY + (fragmentViewport.clientHeight || layout.maxY - layout.minY)
    };
    const reach = Math.max(8, 20 * assembly.scale);
    const toPage = (point: Point): Point => ({ x: view.minX + point.x - fragmentViewport.scrollLeft, y: view.minY + point.y - fragmentViewport.scrollTop });
    // What a click on each open valence reaches, clipped to the viewport's client area: only that part can be
    // clicked, so only that part counts against a place (none of it, when it is scrolled out).
    const valences = assembly.fragments.flatMap(fragment => fragment.ports
      .filter(port => !port.connectedTo)
      .map(port => assembly.atomPosition(port.starAtomId))
      .filter((point): point is Point => !!point)
      .map(toPage)
      .map(point => ({
        minX: Math.max(view.minX, point.x - reach), minY: Math.max(view.minY, point.y - reach),
        maxX: Math.min(view.maxX, point.x + reach), maxY: Math.min(view.maxY, point.y + reach)
      }))
      .filter(box => box.minX < box.maxX && box.minY < box.maxY));
    // Every card, as seen through the viewport's client area (the part of each the player sees), in page coordinates;
    // in build mode the build area's title strip too, which holds the line that says what to do next.
    const buildTitle = assembly.buildAreaZones()?.buildTitle;
    const cards = [...assembly.clusters().map(cluster => assembly.cardBox(cluster)), ...(buildTitle ? [buildTitle] : [])]
      .map(box => ({
        minX: Math.max(view.minX, view.minX + box.minX - fragmentViewport.scrollLeft), minY: Math.max(view.minY, view.minY + box.minY - fragmentViewport.scrollTop),
        maxX: Math.min(view.maxX, view.minX + box.maxX - fragmentViewport.scrollLeft), maxY: Math.min(view.maxY, view.minY + box.maxY - fragmentViewport.scrollTop)
      }))
      .filter(box => box.minX < box.maxX && box.minY < box.maxY);
    // The part of the workspace seen now, in its content's coordinates.
    const shownTop = workspace.scrollTop;
    const shownBottom = Math.min(page.contentHeight, shownTop + (workspace.clientHeight || Math.max(1, win.innerHeight - 52)));
    // Two sizes: as wide as its text inside the viewport, and as wide as 20rem and the page allow elsewhere.
    const room = Math.max(0, view.maxX - view.minX - 2 * CLICK_NOTICE_INSET);
    clickNotice.style.width = "max-content";
    clickNotice.style.maxWidth = `${Math.min(CLICK_NOTICE_MAX_WIDTH, room)}px`;
    const narrow = { width: Math.min(clickNotice.offsetWidth, room), height: clickNotice.offsetHeight, left: 0 };
    narrow.left = (view.minX + view.maxX - narrow.width) / 2;
    const pageWidth = workspace.clientWidth || win.innerWidth;
    const beside = page.spectrum.minX >= layout.maxX;
    const wideRoom = beside ? page.spectrum.maxX - page.spectrum.minX : pageWidth;
    const wideWidth = Math.max(0, Math.min(CLICK_NOTICE_MAX_WIDTH, wideRoom - 2 * CLICK_NOTICE_INSET));
    clickNotice.style.width = clickNotice.style.maxWidth = `${wideWidth}px`;
    const wideLeft = beside ? page.spectrum.minX : 0;
    const wide = { width: wideWidth, height: clickNotice.offsetHeight, left: wideLeft + (wideRoom - wideWidth) / 2 };
    const places = [
      { size: narrow, top: view.minY + CLICK_NOTICE_INSET, rank: 0 },
      { size: narrow, top: view.maxY - CLICK_NOTICE_INSET - narrow.height, rank: 0 },
      { size: wide, top: beside ? page.spectrum.minY + CLICK_NOTICE_INSET : layout.maxY + CLICK_NOTICE_INSET, rank: 1 },
      { size: wide, top: shownTop + CLICK_NOTICE_INSET, rank: 2 },
      { size: wide, top: shownBottom - CLICK_NOTICE_INSET - wide.height, rank: 2 }
    ].flatMap((place, order) => {
      const { size } = place;
      const top = Math.max(shownTop, Math.min(place.top, shownBottom - size.height));
      // The spectrum panel's place counts only where it is seen whole without being pushed over the viewport.
      if (place.rank === 1 && (beside
        ? top !== place.top || top + size.height > page.spectrum.maxY - CLICK_NOTICE_INSET
        : top < layout.maxY)) return [];
      // Scored where it is drawn: at the rounded position.
      const left = Math.round(size.left);
      const drawnTop = Math.round(top);
      const overlaps = (box: WorldBox) => box.minX < left + size.width && box.maxX > left && box.minY < drawnTop + size.height && box.maxY > drawnTop;
      const coveredValences = valences.filter(overlaps).length;
      const coveredCards = cards.filter(overlaps).length;
      const unmoved = top === place.top;
      // Its own rank when it sits where it was meant to, seen whole and clear (rank 0 also of every card and
      // inside the viewport); otherwise rank 2, to be judged by what it covers.
      const clear = unmoved && coveredValences === 0 && (place.rank === 1 || (place.rank === 0 && coveredCards === 0 && drawnTop >= view.minY && drawnTop + size.height <= view.maxY));
      const rank = clear ? place.rank : 2;
      return [{ size, left, top: drawnTop, key: [rank, rank === 2 ? coveredValences : 0, rank === 2 ? coveredCards : 0, order] }];
    }).sort((a, b) => a.key[0] - b.key[0] || a.key[1] - b.key[1] || a.key[2] - b.key[2] || a.key[3] - b.key[3]);
    const { size, left, top } = places[0];
    clickNotice.style.width = `${size === narrow ? "max-content" : size.width + "px"}`;
    clickNotice.style.maxWidth = `${size === narrow ? Math.min(CLICK_NOTICE_MAX_WIDTH, room) : size.width}px`;
    clickNotice.style.left = `${left}px`;
    clickNotice.style.top = `${top}px`;
  }

  /**
   * No join is possible anywhere (in build mode: none onto the build piece, assembly.ts canJoinAny) and neither Break a
   * Bond nor Undo frees anything, while the problem is unmatched and no build piece waits for a tap
   * (DEAD_END_NOTICE, BUILD_AREA_DEAD_END_NOTICE).
   */
  function deadEnd(): boolean {
    return !isMatched && !buildPieceIsAnswer && !assembly.hasJoinedBonds() && assembly.undoStack.length === 0 && !assembly.canJoinAny();
  }

  /** The dead end's notice for the board shown. */
  function deadEndNotice(): string {
    return assembly.buildAnchor !== null ? BUILD_AREA_DEAD_END_NOTICE : DEAD_END_NOTICE;
  }

  /** The start of a player action: the click notice answered the previous one, so it goes (see clickNoticeText). */
  function clearClickNotice(): void {
    if (clickNoticeText === null) return;
    clickNoticeText = null;
    updateFragmentNotice();
  }

  /** The current action's answer in the click notice (never while the problem is matched). */
  function showClickNotice(text: string | null): void {
    clickNoticeText = isMatched ? null : text;
    updateFragmentNotice();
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

  /**
   * The problem to deal for (levelIdx, problemIdx): that one, or, when its target is refused as it comes to be
   * read (a loaded bank's target its loader had no time for: validateBeforeDeal), the next one in the
   * direction `step` that can be dealt; null when none can. Only targets that have been read are dealt.
   * Reading spends DEAL_READ_MS at most before the walk settles for a target already read; only when there
   * is none does it read on.
   */
  function playableProblem(levelIdx: number, problemIdx: number, step: 1 | -1): [number, number] | null {
    const wrap = (value: number, length: number) => ((value % length) + length) % length;
    const total = levels.reduce((sum, level) => sum + level.problems.length, 0);
    const deadline = win.performance.now() + DEAL_READ_MS;
    for (const timed of [true, false]) {
      let l = wrap(levelIdx, levels.length);
      let p = wrap(problemIdx, levels[l].problems.length);
      let leftUnread = false;
      for (let tried = 0; tried < total; tried++) {
        const problem = levels[l].problems[p];
        if (problem.targetUnchecked && timed && win.performance.now() >= deadline) {
          leftUnread = true;
        } else {
          const unread = problem.targetUnchecked === true;
          const notices: string[] = [];
          const refusal = validateBeforeDeal(problem, notices);
          if (notices.length > 0) noteBankNotices(notices);
          if (refusal === undefined) return [l, p];
          if (unread) noteSkippedProblem(l, p, refusal);
        }
        p += step;
        if (p >= levels[l].problems.length) {
          l = wrap(l + 1, levels.length);
          p = 0;
        } else if (p < 0) {
          l = wrap(l - 1, levels.length);
          p = levels[l].problems.length - 1;
        }
      }
      if (!leftUnread) break;
    }
    return null;
  }

  /** A loaded problem refused as it came to be dealt joins the bank's notices, named by its place in the file. */
  function noteSkippedProblem(levelIdx: number, problemIdx: number, refusal: string): void {
    noteBankNotices([`${problemEntryName(levels[levelIdx].problems[problemIdx], levelIdx, problemIdx)}: ${refusal}; skipped.`]);
  }

  /** Notices about a loaded problem made as it came to be dealt join the bank's notices. */
  function noteBankNotices(notices: readonly string[]): void {
    bankNotices = [...bankNotices, ...notices];
    showBankNotices();
  }

  /** No problem of the loaded bank can be dealt: back to the built-in bank, with a notice. */
  function useBuiltInBank(): void {
    const source = bankSource ?? "The question bank";
    levels = LEVELS;
    defaultTimeSec = DEFAULT_PROBLEM_TIME_SEC;
    gracePeriodSec = TIMER_GRACE_PERIOD_SEC;
    const label = $("loaded-bank-label");
    label.textContent = "Load structures.js";
    label.title = "";
    showBankNotice(`${source}: none of its problems can be played; the built-in problems are used.`, bankNotices);
    bankSource = null;
    bankNotices = [];
    populateLevelDropdown();
  }

  function loadProblem(problemIdx: number, levelIdx = currentLevelIndex, step: 1 | -1 = 1): void {
    let found = playableProblem(levelIdx, problemIdx, step);
    if (!found) {
      useBuiltInBank();
      found = playableProblem(0, 0, 1)!;
    }
    [currentLevelIndex, currentProblemIndex] = found;
    resetSpectrumWindow();
    const level = levels[currentLevelIndex];
    const problem = level.problems[currentProblemIndex];
    $<HTMLSelectElement>("level-select").value = String(currentLevelIndex);

    const molecule = OCL.Molecule.fromSmiles(problem.smiles);
    const counts = elementCounts(molecule);
    target = { problem, molecule, counts, formula: formulaFromCounts(counts), multiplets: [], assignments: [], assignmentNote: null, state: "pending" };
    predictTarget();

    $("problem-counter").textContent = `Problem ${currentProblemIndex + 1} / ${level.problems.length}`;
    setFormula($("target-formula-badge"), target.formula);
    const hintLabel = $("problem-hint-label");
    hintLabel.textContent = problem.hint || problem.name;
    // The label truncates; its title shows the whole hint.
    hintLabel.title = hintLabel.textContent;

    surface.newProblem();
    fragmentCarry.newProblem();
    isMatched = false;
    // A new problem starts afresh: the click notice answered the last one's actions.
    clickNoticeText = null;
    hideMatchCelebration();
    if (mode === "fragments" || fellBackToDraw) {
      // Fragments, the starting mode, unless the player chose Draw: back to it after an automatic fall-back.
      if (mode === "fragments") dealFragments();
      else setMode("fragments", true);
      fellBackToDraw = false;
      if (assembly.fragments.length === 0) {
        // Nothing to deal (the fragment notice says why): the problem starts in Draw instead.
        setMode("draw", true);
        fellBackToDraw = true;
      }
    } else {
      // Draw mode deals the fragments only when Fragments mode is next shown. Clear the previous
      // puzzle's assembly now: its joins are not this puzzle's, so they must not count as progress
      // (the leave prompt) on an untouched new one.
      assembly.load([], fragmentView());
      assemblyProblem = null;
      fragmentNotice = null;
      fragmentInfo = null;
      spareCardNotice = null;
      resetFragmentPointerState();
    }
    if (timerMayRun()) startProblemTimer(problemTimeLimit(problem, defaultTimeSec));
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
  /**
   * Score the match, at the moment it is made: the clock stops, and the problem's points (once per problem, with
   * the time left now) go to the score. Returns the breakdown the celebration shows.
   */
  function awardMatchPoints(): string {
    stopProblemTimer();
    let earnedPoints: number;
    let breakdown: string;
    const earlier = earnedProblems.get(problemScoreKey(target.problem));
    if (earlier !== undefined) {
      // Switching modes or editing and re-solving the same problem scores it only once; a re-solve names the points.
      earnedPoints = 0;
      breakdown = `Already scored: +${earlier} pts earned on your first solve`;
    } else if (!timerEnabled) {
      earnedPoints = 500;
      breakdown = "+500 pts (timer off)";
    } else {
      // His v17.7 triggerCelebration: 500 base, plus the speed bonus of the time left (none once it is up).
      const basePoints = 500;
      const speedBonus = Math.round((Math.max(0, timeRemainingSec) / Math.max(1, problemTimeLimitSec)) * 500);
      earnedPoints = basePoints + speedBonus;
      breakdown = `+${earnedPoints} pts (${basePoints} base + ${speedBonus} speed bonus)`;
    }
    totalScore += earnedPoints;
    if (earlier === undefined) earnedProblems.set(problemScoreKey(target.problem), earnedPoints);
    updateScoreDisplay();
    return breakdown;
  }

  /** The congratulations card, confetti and the spectra merging, for a match awardMatchPoints has scored. */
  function showMatchCelebration(breakdown: string): void {
    const level = levels[currentLevelIndex];
    const problem = level.problems[currentProblemIndex];
    const isLastInLevel = currentProblemIndex === level.problems.length - 1;
    const hasNextLevel = currentLevelIndex < levels.length - 1;
    const subtitle = $("congrats-subtitle");
    const nextBtnText = $("btn-congrats-next").querySelector("span")!;
    $("congrats-score-breakdown").textContent = breakdown;
    const formula = target.formula;
    if (isLastInLevel && hasNextLevel) {
      congratsSubtitle = () => `Level Complete! You solved ${problem.name} and mastered ${level.title}.`;
      nextBtnText.textContent = `Start ${levels[currentLevelIndex + 1].title}`;
    } else if (isLastInLevel && !hasNextLevel) {
      congratsSubtitle = () => `Amazing! You solved ${problem.name} and completed all levels!`;
      nextBtnText.textContent = "Restart Level 1";
    } else if (mode === "fragments") {
      congratsSubtitle = shown => `You assembled ${problem.name} and matched its ${nucleusLabel(shown)} NMR spectrum!`;
      nextBtnText.textContent = "Next Problem";
    } else {
      congratsSubtitle = () => `Spot on! You elucidated ${problem.name} (${formula}).`;
      nextBtnText.textContent = "Next Problem";
    }
    subtitle.textContent = congratsSubtitle(nucleus);
    const compactName = $("congrats-compact-name");
    compactName.textContent = problem.name;
    compactName.title = subtitle.textContent;
    const compactPoints = breakdown.startsWith("Already scored") ? "+0 pts" : breakdown.split(" (")[0];
    $("congrats-compact-points").textContent = compactPoints;
    $("congrats-compact-points").title = breakdown;
    const ctaWrap = $("next-problem-cta-wrap");
    ctaWrap.classList.add("hidden");
    $("congrats-overlay").classList.remove("hidden");
    syncPhoneSurfaces();
    relayoutFragments();
    startConfettiBurst();
    requestSolveGlide();
    clearTimeout(nextButtonTimer);
    nextButtonTimer = setTimeout(() => {
      ctaWrap.classList.remove("hidden");
      relayoutFragments();
    }, NEXT_BUTTON_DELAY_MS);
  }

  /** The spectrum panel's own height (his v17.7 basePanelH: h-[290px] sm:h-[315px]). */
  const baseSpectrumHeight = () => (win.innerWidth >= 640 ? 315 : 290);

  /** Grow the spectrum panel by `px` (his expandedPanelH): its height in Draw mode, its laid-out height in Fragments mode. */
  function setSpectrumExpansion(px: number): void {
    const changed = px !== spectrumExpandPx;
    spectrumExpandPx = px;
    if (shownMode() === "fragments") {
      if (changed && applyFragmentLayout()) renderDrawing();
    } else {
      applyDrawSpectrumHeight();
    }
  }

  /** The spectrum panel's height in Draw mode's page: its own, grown by spectrumExpandPx. */
  function applyDrawSpectrumHeight(): void {
    spectrumPanel.style.height = !phone() && spectrumExpandPx > 0 ? `${Math.round(baseSpectrumHeight() + spectrumExpandPx)}px` : "";
  }

  /**
   * His v17.7 startSpectrumOverlayAnimation: the target glides onto the prediction (650 ms), then the
   * spectrum panel grows (580 ms, by 16% of the window's height, 95-130 px) and the structure card fades in.
   */
  function startSpectrumOverlayAnimation(): void {
    if (overlayAnimId !== null) win.cancelAnimationFrame(overlayAnimId);
    const startTime = win.performance.now();
    const maxExpandPx = Math.min(130, Math.max(95, Math.round(win.innerHeight * 0.16)));
    const animateOverlay = (now: number) => {
      if (!isMatched || disposed) {
        overlayAnimProgress = 0;
        expandAnimProgress = 0;
        overlayAnimId = null;
        if (!disposed) {
          setSpectrumExpansion(0);
          renderSpectra();
        }
        return;
      }
      const elapsed = now - startTime;
      overlayAnimProgress = easeInOutCubic(Math.min(1, elapsed / MERGE_MS));
      expandAnimProgress = elapsed > MERGE_MS ? easeInOutCubic(Math.min(1, (elapsed - MERGE_MS) / EXPAND_MS)) : 0;
      setSpectrumExpansion(Math.round(maxExpandPx * expandAnimProgress));
      glowPulsePhase += 0.08;
      renderSpectra();
      overlayAnimId = win.requestAnimationFrame(animateOverlay);
    };
    overlayAnimId = win.requestAnimationFrame(animateOverlay);
  }

  /** A solve's glide: once the student's prediction is drawn and has shown for a beat, or without it (failed, or late). */
  function requestSolveGlide(): void {
    cancelGlideWait();
    glideWait = { phase: "prediction", timer: setTimeout(startGlideNow, SOLVE_PREDICTION_WAIT_MS) };
    syncGlideWait();
  }

  /** Move a waiting glide on by the live prediction's state; called where a prediction is asked (scheduleLivePrediction) and lands (afterPrediction). */
  function syncGlideWait(): void {
    if (!glideWait) return;
    if (!isMatched || disposed) return cancelGlideWait();
    if (liveState === "pending") {
      // Asked again (a nucleus switch): wait for the new prediction, never the dropped one.
      if (glideWait.phase !== "prediction") {
        clearTimeout(glideWait.timer);
        glideWait = { phase: "prediction", timer: setTimeout(startGlideNow, SOLVE_PREDICTION_WAIT_MS) };
      }
      return;
    }
    if (liveState === "ready") {
      // Drawn now (afterPrediction rendered it): shown on its own for a beat, then the target glides onto it.
      if (glideWait.phase !== "beat") {
        clearTimeout(glideWait.timer);
        glideWait = { phase: "beat", timer: setTimeout(startGlideNow, SOLVE_PREDICTION_BEAT_MS) };
      }
      return;
    }
    // No prediction to wait for (failed, or nothing to predict): the glide runs as it always did.
    startGlideNow();
  }

  function startGlideNow(): void {
    cancelGlideWait();
    if (isMatched && !disposed) startSpectrumOverlayAnimation();
  }

  function cancelGlideWait(): void {
    if (glideWait) clearTimeout(glideWait.timer);
    glideWait = null;
  }

  function hideMatchCelebration(): void {
    cancelGlideWait();
    clearTimeout(nextButtonTimer);
    clearTimeout(celebrationDelay);
    celebrationDelay = undefined;
    if (overlayAnimId !== null) {
      win.cancelAnimationFrame(overlayAnimId);
      overlayAnimId = null;
    }
    overlayAnimProgress = 0;
    expandAnimProgress = 0;
    peakPopover.close();
    hoveredMultiplet = null;
    peakHits = [];
    structureCard.hide();
    if (spectrumExpandPx !== 0 || spectrumPanel.style.height !== "") setSpectrumExpansion(0);
    glowPulsePhase = 0;
    const congrats = $("congrats-overlay");
    const wasShown = !congrats.classList.contains("hidden");
    congrats.classList.add("hidden");
    $("next-problem-cta-wrap").classList.add("hidden");
    syncPhoneSurfaces();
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
    // His v17.7 clock: the problem's time counts down first, then the grace period shows ("Grace 4s").
    const clampedRemaining = Math.max(0, timeRemainingSec);
    const inGrace = clampedRemaining <= 0 && graceRemainingSec > 0 && !isTimeExpired;
    const ratio = problemTimeLimitSec > 0 ? Math.max(0, Math.min(1, clampedRemaining / problemTimeLimitSec)) : 0;
    timerEl.textContent = inGrace ? `Grace ${graceRemainingSec.toFixed(0)}s` : `${clampedRemaining.toFixed(1)}s`;
    barFillEl.style.width = `${(ratio * 100).toFixed(2)}%`;
    if (isMatched) {
      pillEl.className = "flex items-center gap-1 font-mono-code text-xs font-bold text-emerald-600";
      barFillEl.className = "h-full bg-emerald-500 transition-[width,background-color] duration-200 ease-out origin-left";
    } else if (inGrace) {
      pillEl.className = "flex items-center gap-1 font-mono-code text-xs font-bold text-amber-600";
      barFillEl.className = "h-full bg-amber-500 transition-[width,background-color] duration-100 ease-linear origin-left";
    } else if (clampedRemaining <= 0) {
      pillEl.className = "flex items-center gap-1 font-mono-code text-xs font-bold text-rose-600";
      barFillEl.className = "h-full bg-rose-600 transition-[width,background-color] duration-100 ease-linear origin-left";
    } else if (ratio < 0.25) {
      pillEl.className = "flex items-center gap-1 font-mono-code text-xs font-bold text-rose-600 animate-pulse";
      barFillEl.className = "h-full bg-rose-600 transition-[width,background-color] duration-100 ease-linear origin-left";
    } else {
      pillEl.className = "flex items-center gap-1 font-mono-code text-xs font-bold text-blue-700";
      barFillEl.className = "h-full bg-gradient-to-r from-blue-500 to-emerald-500 transition-[width,background-color] duration-100 ease-linear origin-left";
    }
  }

  /**
   * The countdown runs once the splash is gone and the player can play the current mode: Fragments at once,
   * Draw once the drawing editor has loaded. A problem's time never runs while its tools cannot be used
   * (Start Now pressed while the editor's code still loads, or the editor could not be loaded at all).
   */
  function timerMayRun(): boolean {
    return splashDismissed && !tutorialOpen && (mode === "fragments" || surface.ready);
  }

  /** Run the countdown when the current mode can be played, and hold it (time kept) when it cannot. */
  function syncTimerToMode(): void {
    if (!timerMayRun()) stopProblemTimer();
    else if (timerIntervalId === null) runTimer();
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
    if (!timerMayRun() || !timerEnabled || isMatched || isTimeExpired) return;
    timerLastTickMs = win.performance.now();
    timerIntervalId = setInterval(() => {
      if (isMatched) {
        stopProblemTimer();
        return;
      }
      const now = win.performance.now();
      const dt = (now - timerLastTickMs) / 1000;
      timerLastTickMs = now;
      // His v17.7 tick: the problem's time first, then the grace period; the time is up once both are spent.
      // A late tick (a throttled background tab) carries what overflows the countdown into the grace period.
      const fromCountdown = Math.min(timeRemainingSec, dt);
      timeRemainingSec = Math.max(0, timeRemainingSec - fromCountdown);
      graceRemainingSec = Math.max(0, graceRemainingSec - (dt - fromCountdown));
      if (timeRemainingSec <= 0 && graceRemainingSec <= 0 && !isTimeExpired) {
        isTimeExpired = true;
        stopProblemTimer();
        // A build piece waiting for its tap keeps asking for it.
        if (buildPieceIsAnswer) {
          updateTimerDisplay();
          return;
        }
        $("match-pill").className = "flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium bg-amber-50 text-amber-700 border border-amber-300 transition-colors";
        $("match-dot").className = "w-2 h-2 rounded-full bg-amber-500";
        setMatchText(timeUpText(true));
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
    const shown = [...hudRight.children].filter(child =>
      shownElement(child) && !(phone() && child.id === "debug-panel")) as HTMLElement[];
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
    if (shownMode() !== "fragments") return false;
    syncPhoneSurfaces();
    const width = workspace.clientWidth || win.innerWidth;
    const height = workspace.clientHeight || Math.max(1, win.innerHeight - 52);
    const card = congratsOverlay.firstElementChild as HTMLElement | null;
    const compact = landscapePhone();
    const upright = uprightPhone();
    const measureLayout = () => fragmentPageLayout({
      width, height, landscapePhone: compact, uprightPhone: upright,
      toolbar: sizeOf(fragmentToolbar, compact ? { width: 50, height: 176 } : upright ? { width: 176, height: 50 } : { width: 164, height: 44 }),
      modeSwitch: sizeOf(modeSwitch, { width: 142, height: phone() ? 50 : 30 }),
      hud: hudSize(),
      ...(shownElement(congratsOverlay) && !landscapePhone() && card ? { congrats: sizeOf(card, { width: Math.min(448, width - 32), height: phone() ? 48 : 170 }) } : {}),
      // Phones keep the shared-axis spectrum compact; desktop growth still gives the structure card its room.
      spectrumHeight: upright ? UPRIGHT_PHONE_SPECTRUM_HEIGHT : baseSpectrumHeight() + spectrumExpandPx,
      ...(spectrumExpandPx > 0 && !upright ? { minSpectrumHeight: MIN_SPECTRUM_HEIGHT + spectrumExpandPx } : {})
    });
    let layout: FragmentPageLayout;
    if (compact && spareCardNotice !== null) {
      // A short sideways phone keeps the board it had without this optional line; every other notice stays.
      setFragmentDealNotice(false);
      const withoutSpare = measureLayout();
      setFragmentDealNotice(true);
      const withSpare = measureLayout();
      const boardSize = (page: FragmentPageLayout) => ({
        width: page.viewport.maxX - page.viewport.minX, height: page.viewport.maxY - page.viewport.minY
      });
      const beforeSpare = boardSize(withoutSpare);
      const afterSpare = boardSize(withSpare);
      spareCardHidden = afterSpare.width < beforeSpare.width || afterSpare.height < beforeSpare.height;
      if (spareCardHidden) {
        setFragmentDealNotice(false);
        layout = withoutSpare;
      } else layout = withSpare;
    } else {
      // Anywhere else a line an earlier layout left out is no longer left out: the deal's notices are written again in
      // full (a spare-card line only if this deal has a spare card; the flag may be left from an earlier deal), before
      // the page is measured.
      if (spareCardHidden) {
        spareCardHidden = false;
        setFragmentDealNotice(true);
      }
      layout = measureLayout();
    }
    const before = JSON.stringify(fragmentPage);
    const oldViewport = fragmentPage?.viewport;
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
    const compactCongrats = phone() && layout.congrats !== null;
    congratsOverlay.style.left = compactCongrats ? px(layout.congrats!.minX) : "";
    congratsOverlay.style.width = compactCongrats ? px(layout.congrats!.maxX - layout.congrats!.minX) : "";
    congratsOverlay.style.height = compactCongrats ? px(layout.congrats!.maxY - layout.congrats!.minY) : "";
    congratsOverlay.style.right = compactCongrats ? "auto" : "";
    congratsOverlay.style.bottom = compactCongrats ? "auto" : "";
    congratsOverlay.style.top = layout.congrats ? px(layout.congrats.minY) : "";
    spectrumPanel.style.left = px(layout.spectrum.minX);
    spectrumPanel.style.top = px(layout.spectrum.minY);
    spectrumPanel.style.width = px(layout.spectrum.maxX - layout.spectrum.minX);
    spectrumPanel.style.height = px(layout.spectrum.maxY - layout.spectrum.minY);
    spectrumPanel.style.right = "auto";
    spectrumPanel.style.bottom = "auto";
    place(fragmentViewport, layout.viewport);
    place(fragmentOverlay, layout.viewport);
    fragmentCanvas.style.height = px(layout.contentHeight);
    // A window too small for the minimum viewport and spectrum scrolls rather than overlapping them.
    workspace.style.overflowY = layout.contentHeight > height ? "auto" : "";
    const resized = !oldViewport || oldViewport.maxX - oldViewport.minX !== layout.viewport.maxX - layout.viewport.minX ||
      oldViewport.maxY - oldViewport.minY !== layout.viewport.maxY - layout.viewport.minY;
    // A deal nobody has touched yet is dealt again for the viewport's new size (never a moved fragment).
    if (resized && assembly.refit(fragmentView())) {
      fragmentViewport.scrollLeft = 0;
      fragmentViewport.scrollTop = 0;
    } else if (resized) {
      // Cards the player has moved stay put while the new viewport shows them; any it does not go to the
      // nearest free place in view (assembly.ts relocate); the current piece is scrolled into view when drawn.
      assembly.relocate(fragmentView());
      revealPending = true;
    }
    placeClickNotice();
    optionsPanel.reposition();
    return JSON.stringify(layout) !== before;
  }

  /** Back to Mark's page as it is in Draw mode. */
  function clearFragmentLayout(): void {
    for (const element of LAID_OUT) {
      for (const property of ["left", "top", "width", "height", "right", "bottom", "transform"] as const) element.style[property] = "";
    }
    workspace.style.overflowY = "";
    workspace.scrollTop = 0;
    fragmentPage = null;
    if (landscapePhone()) {
      modeSwitch.style.left = `${landscapeDrawSwitchLeft(win.innerHeight)}px`;
      modeSwitch.style.top = "12px";
      modeSwitch.style.transform = "none";
    }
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
    if (target.problem.fragmentsError) {
      // A loaded bank's fragment list that cannot give its target: kept as written, never dealt.
      fragmentNotice = `The question bank's fragments for ${name} cannot be used: ${target.problem.fragmentsError}. Switch to Draw mode to solve it.`;
    } else {
      try {
        templates = fragmentsForProblem(target.problem);
        fragmentNotice = templates.length > 0 ? null : `No fragments could be made for ${name}. Switch to Draw mode to solve it.`;
      } catch (err) {
        templates = [];
        fragmentNotice = `Fragments could not be made for ${name} (${(err as Error).message}). Switch to Draw mode to solve it.`;
      }
    }
    if (fragmentNotice === null && !fragmentsSupportTarget(target.problem.smiles)) {
      // Fragments mode builds no stereochemistry, so a target that states some could never be matched.
      templates = [];
      fragmentNotice = `${name} states stereochemistry (an E/Z double bond or a stereocentre), which Fragments mode does not build. Switch to Draw mode to solve it.`;
    }
    let confirmedBuildable = false;
    if (fragmentNotice === null && templates.length > 0) {
      // Every set is checked before it is dealt (generated sets, and a loaded bank's set its loader had no
      // time to check): one that can never give the target is not dealt. An undecided one is.
      const check = checkBeforeDeal(target.problem.smiles, templates);
      confirmedBuildable = check.status === "buildable";
      if (check.status === "unbuildable") {
        templates = [];
        fragmentNotice = `The fragments for ${name} cannot be assembled into it (${check.reason}). Switch to Draw mode to solve it.`;
      }
    }
    fragmentInfo = templates.some(template => template.statedStereo)
      ? "Stereo marks in this problem's fragments were ignored: Fragments mode builds no stereochemistry."
      : null;
    spareCardNotice = fragmentNotice === null && confirmedBuildable && dealHasSpareCard(target.problem.smiles, templates) ? SPARE_CARD_NOTICE : null;
    applyFragmentLayout();
    // In build mode the deal's start card is the anchor (suggestedStart.ts buildAreaStart), from the deal's own check.
    const anchor = templates.length > 0 && buildAreaWanted() ? buildAreaStart(target.problem, templates) : null;
    assembly.load(templates, fragmentView(), suggestedStartFragment(target.problem, templates), anchor);
    buildPieceIsAnswer = false;
    // What the deal itself did (a fragment ChemDraft could not lay out) belongs with the deal, never in the click notice.
    if (assembly.notice !== null) fragmentInfo = fragmentInfo === null ? assembly.notice : `${assembly.notice} ${fragmentInfo}`;
    fragmentViewport.scrollLeft = 0;
    fragmentViewport.scrollTop = 0;
    assemblyProblem = target.problem;
    resetFragmentPointerState();
  }

  function updateBreakBondButtonUI(): void {
    const btn = $("btn-break-bond");
    const label = $("break-bond-label");
    btn.setAttribute("aria-pressed", String(breakBondMode));
    btn.setAttribute("aria-label", breakBondMode ? "Cancel Break" : "Break a Bond");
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

  /** Scroll the fragment viewport by the least that shows the current piece's card whole (it may be larger). */
  function revealCurrentPiece(): void {
    const cluster = assembly.currentCluster();
    const width = fragmentViewport.clientWidth;
    const height = fragmentViewport.clientHeight;
    if (!cluster || !width || !height) return;
    const box = assembly.cardBox(cluster);
    const into = (scroll: number, min: number, max: number, size: number) =>
      min < scroll || max - min > size ? Math.max(0, min) : max > scroll + size ? max - size : scroll;
    fragmentViewport.scrollLeft = into(fragmentViewport.scrollLeft, box.minX, box.maxX, width);
    fragmentViewport.scrollTop = into(fragmentViewport.scrollTop, box.minY, box.maxY, height);
  }

  function undoFragmentAction(): void {
    if (!assembly.undo(fragmentView())) return;
    selectedPort = null;
    hoverPort = null;
    hoverJoinedBond = null;
    // As after a join or a break: the current piece is scrolled wholly into view once the world is drawn.
    revealPending = true;
    recomputeAndRenderAll();
  }

  /** The Fragments board's own evaluation, whatever mode the game is in (a switch of the board, the tutorial's preview). */
  function boardDiagnostics(): ReturnType<typeof evaluateMatchDiagnostics> {
    return evaluateMatchDiagnostics("fragments", readAssembledGraph(assembly.structureGraph()));
  }

  /**
   * Put the Fragments board in the mode the setting wants now (buildAreaWanted: the switch and the window's width),
   * nothing joined lost and the score and the timer untouched (assembly.ts setBuildArea). Only while Fragments' page is
   * shown (the game's mode or the tutorial's preview), never during a drag (endFragmentDrag follows it up), and never
   * while the board holds a solved problem: it then follows at the next deal (dealFragments), or once the problem is
   * unsolved again (recomputeAndRenderAll, after an undo or a break). A selected valence, Break a Bond and the click
   * notice are dropped. Returns whether the board switched; the caller draws it.
   */
  function switchBoardToSetting(): boolean {
    const problem = assemblyProblem;
    if (!problem || assembly.fragments.length === 0 || shownMode() !== "fragments" || fragmentDrag) return false;
    const wanted = buildAreaWanted();
    if (wanted === (assembly.buildAnchor !== null) || boardDiagnostics().matched) return false;
    const templates = assembly.fragments.map(fragment => fragment.template);
    const start = wanted ? buildAreaStart(problem, templates) : null;
    if (wanted && start === null) return false;
    if (!assembly.setBuildArea(start, fragmentView(), wanted ? buildAreaUsable(problem, templates) : undefined)) return false;
    selectedPort = null;
    hoverPort = null;
    hoverJoinedBond = null;
    breakBondMode = false;
    updateBreakBondButtonUI();
    fragmentViewport.scrollLeft = 0;
    fragmentViewport.scrollTop = 0;
    revealPending = true;
    buildPieceIsAnswer = !!boardDiagnostics().waiting;
    // The click notice answered the other board; a dead end said there is worked out again for this one.
    const deadEndShown = clickNoticeText === DEAD_END_NOTICE || clickNoticeText === BUILD_AREA_DEAD_END_NOTICE;
    clickNoticeText = deadEndShown && deadEnd() ? deadEndNotice() : null;
    return true;
  }

  /**
   * The setting or the window changed (the options panel's switch, a resize, the end of a drag): the board follows it
   * where it may (switchBoardToSetting) and is drawn again, with its structure read and predicted in Fragments mode
   * (nothing scores before the player's next action), and the tutorial's text, should it describe the board.
   */
  function followBuildArea(): void {
    if (!switchBoardToSetting()) return;
    if (mode === "fragments") recomputeAndRenderAll();
    else {
      updateFragmentNotice();
      renderDrawing();
    }
    if (tutorialOpen) tutorial.refresh();
  }

  /* ------------------------------------------------------------------ */
  /* Mode switch                                                         */
  /* ------------------------------------------------------------------ */
  /** Show the page of a mode: the switch's pressed button, the mode's toolbar, canvases and cards. */
  function showMode(next: GameMode): void {
    syncPhoneSurfaces();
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
    surface.setActive(!fragments);
    $("fragment-toolbar").classList.toggle("hidden", !fragments);
    fragmentCanvas.classList.toggle("hidden", !fragments);
    fragmentViewport.classList.toggle("hidden", !fragments);
    fragmentOverlay.classList.toggle("hidden", !fragments);
    // His v7 page has neither the atoms-remaining card nor the drawing hint.
    $("remaining-formula-card").classList.toggle("hidden", fragments);
    $("draw-hint").classList.toggle("hidden", fragments);
    // The structure read is always the game's mode's, whichever page the tutorial shows.
    $("drawn-formula-label").textContent = mode === "fragments" ? "Assembled:" : "Drawn:";
    $("debug-drawn-label").textContent = mode === "fragments" ? "Assembled SMILES (per component):" : "Drawn SMILES (OpenChemLib):";
    updateToolbar();
  }

  /**
   * Switch modes. `automatic`: the game switched (to Draw for a problem with no fragments to deal, and back
   * to Fragments on the next problem); a switch the player makes ends that, so their choice of Draw stays.
   */
  function setMode(next: GameMode, automatic = false): void {
    const leaving = mode;
    mode = next;
    // A switch (even to the mode already shown) is an action: the click notice answered the one before.
    clickNoticeText = null;
    // A mode picked while the tutorial shows another's page is the game's mode now, and its page is shown.
    previewedMode = null;
    if (!automatic) fellBackToDraw = false;
    showMode(next);
    const fragments = next === "fragments";
    setFormula($("target-formula-badge"), target.formula);
    if (fragments) applyFragmentLayout();
    else clearFragmentLayout();
    if (fragments && assemblyProblem !== target.problem) dealFragments();
    else resetFragmentPointerState();
    recomputeAndRenderAll();
    // Fragments plays at once; Draw only once its editor has loaded.
    syncTimerToMode();
    updateTimerDisplay();
    renderSpectra();
    if (fragments) fragmentCarry.leaveDraw();
    else if (leaving === "fragments") fragmentCarry.enterDraw();
  }

  /**
   * The tutorial shows the page of `view` (null: the game's own mode) for a step about that mode's toolbar.
   * Shown only, never a switch: the game's mode, the drawing, the Fragments structure, the carry offer, the
   * timer and the score are left as they are, so the page is as it was once the tutorial shows the game's
   * mode again. Fragments' page shows this problem's deal (dealt now if it has not been yet).
   */
  function previewMode(view: GameMode | null): void {
    const next = view === mode ? null : view;
    if (next === previewedMode) return;
    previewedMode = next;
    const shown = shownMode();
    showMode(shown);
    if (shown === "fragments") {
      if ((target as TargetState | undefined) && assemblyProblem !== target.problem) dealFragments();
      else applyFragmentLayout();
      // Laid out in the mode the setting wants; the game's own mode shown again is read and predicted as ever.
      if (switchBoardToSetting() && previewedMode === null) recomputeAndRenderAll();
      else if (target as TargetState | undefined) buildPieceIsAnswer = !!boardDiagnostics().waiting;
    } else {
      clearFragmentLayout();
      applyDrawSpectrumHeight();
      // Draw's page has no build piece waiting for its tap (the preview of Fragments may have left one).
      buildPieceIsAnswer = false;
    }
    if (target as TargetState | undefined) {
      updateRemainingFormulaHUD();
      updateFragmentNotice();
    }
    renderDrawing();
    renderSpectra();
  }

  /* ------------------------------------------------------------------ */
  /* Pointer, toolbar and keyboard events                                */
  /* ------------------------------------------------------------------ */
  /*
   * Draw mode: every pointer and key event on the canvas is ChemDraft's (chemdraftSurface.tsx). The page
   * follows the editor: its drawing (read again on every committed edit), its tool (his toolbar shows it,
   * whichever way it was chosen) and its refusals (his drawing hint on desktop, a brief notice on phones).
   */
  const toolButtons = [...doc.querySelectorAll<HTMLButtonElement>(".tool-btn")];
  const drawToolbar = $("draw-toolbar");
  const undoButton = $<HTMLButtonElement>("btn-undo");
  const clearButton = $<HTMLButtonElement>("btn-clear");
  let seenDocument = surface.document;
  let surfaceReady = surface.ready;
  const drawHintText = $("draw-hint-text");
  const drawHintDefault = drawHintText.textContent ?? "";
  const drawToolNotice = $("draw-tool-notice");
  let drawNoticeTimer: ReturnType<typeof setTimeout> | undefined;
  // The shown and the dismissed refusal, each by its id (the same message twice is two refusals, and each
  // shows), or by its text from a surface whose refusals have no id.
  let drawNoticeKey: number | string | null = null;
  let dismissedDrawNotice: number | string | null = null;
  cleanup.push(() => clearTimeout(drawNoticeTimer));
  function updateDrawToolNotice(): void {
    const notice = phone() && shownMode() === "draw" ? surface.notice : undefined;
    if (!notice) {
      clearTimeout(drawNoticeTimer);
      drawNoticeTimer = undefined;
      drawNoticeKey = null;
      dismissedDrawNotice = null;
      drawToolNotice.classList.add("hidden");
      return;
    }
    const key = surface.noticeId ?? notice;
    if (key === dismissedDrawNotice) return;
    if (key === drawNoticeKey && !drawToolNotice.classList.contains("hidden")) return;
    drawNoticeKey = key;
    drawToolNotice.textContent = notice;
    drawToolNotice.classList.remove("hidden");
    clearTimeout(drawNoticeTimer);
    drawNoticeTimer = setTimeout(() => {
      dismissedDrawNotice = key;
      drawNoticeKey = null;
      drawToolNotice.classList.add("hidden");
    }, 2400);
  }
  /** The toolbar follows the editor: its tool and armed element, and nothing to press until it has loaded. */
  function updateToolbar(): void {
    const ready = surface.ready;
    const active = ready ? surface.tool : null;
    for (const button of toolButtons) {
      const on = button.dataset.tool === active;
      button.classList.toggle("active", on);
      for (const name of ["bg-blue-600", "text-white", "shadow-xs"]) button.classList.toggle(name, on);
      button.setAttribute("aria-pressed", String(on));
      button.disabled = !ready;
    }
    undoButton.disabled = !ready;
    clearButton.disabled = !surface.canClear;
    drawToolbar.toggleAttribute("aria-busy", !ready);
    drawToolbar.classList.toggle("mark-toolbar-loading", !ready);
    drawHintText.textContent = surface.notice ?? (ready ? drawHintDefault : EDITOR_LOADING_HINT);
    updateDrawToolNotice();
  }
  cleanup.push(surface.subscribe(() => {
    if (disposed) return;
    updateToolbar();
    if (surface.ready && !surfaceReady) {
      surfaceReady = true;
      // Start Now was pressed while the editor loaded: the problem's time starts now.
      if (timerMayRun() && timerIntervalId === null) runTimer();
    }
    if (surface.document === seenDocument) return;
    seenDocument = surface.document;
    if (mode === "draw") recomputeAndRenderAll();
    else syncLeaveGuard();
  }));
  cleanup.push(surface.onViewChange(() => {
    if (!disposed && mode === "draw") renderDrawing();
  }));

  /**
   * His v17.7 hover once solved: a structure pill, else a peak pill, else (lower part) the nearest target
   * peak within 0.22 ppm, shown only when it has an assignment: an unassigned peak never borrows a
   * neighbour's.
   */
  function multipletAt(x: number, y: number, width: number, height: number, ppm: number): number | null {
    if (!showsAssignments()) return null;
    const onBadge = structureCard.hitTargets.find(hit => inBox(hit.box, x, y)) ?? peakHits.find(hit => inBox(hit.box, x, y));
    if (onBadge) return onBadge.multiplet;
    const zoomed = !isFullSpectrumWindow(spectrumWindow, spectrumAxis(nucleus));
    if (zoomed && (x < PAD_LEFT || x > width - PAD_RIGHT || y < 10 || y > height - 22)) return null;
    if (y <= height * 0.45) return null;
    let nearest: number | null = null;
    const axis = spectrumAxis(nucleus);
    let bestDistance = axis.hoverTolerance * (spectrumWindow.ppmMax - spectrumWindow.ppmMin) / (axis.ppmMax - axis.ppmMin);
    target.multiplets.forEach((multiplet, index) => {
      if (multiplet.shift < spectrumWindow.ppmMin || multiplet.shift > spectrumWindow.ppmMax) return;
      const distance = Math.abs(multiplet.shift - ppm);
      if (distance < bestDistance) {
        bestDistance = distance;
        nearest = index;
      }
    });
    return nearest !== null && target.assignments[nearest] ? nearest : null;
  }

  interface SpectrumTouch {
    x: number;
    y: number;
    startX: number;
    startY: number;
    clientX: number;
    clientY: number;
  }
  const spectrumTouches = new Map<number, SpectrumTouch>();
  const ignoredSpectrumTouches = new Set<number>();
  let spectrumPinch: { window: SpectrumWindow; firstX: number; secondX: number } | null = null;
  let spectrumHadPinch = false;
  let spectrumPanning = false;
  let spectrumMaxDistance = 0;
  let suppressSpectrumClick = false;
  let lastSpectrumTap: { time: number; x: number; y: number } | null = null;

  function captureSpectrumPointer(evt: PointerEvent): void {
    try {
      nmrCanvas.setPointerCapture?.(evt.pointerId);
    } catch {
      // Synthetic events and a pointer that has already ended cannot be captured.
    }
  }

  function clearSpectrumGesture(): void {
    const pointers = [...spectrumTouches.keys()];
    spectrumTouches.clear();
    ignoredSpectrumTouches.clear();
    spectrumPinch = null;
    spectrumHadPinch = false;
    spectrumPanning = false;
    spectrumMaxDistance = 0;
    lastSpectrumTap = null;
    for (const pointerId of pointers) {
      try {
        if (nmrCanvas.hasPointerCapture?.(pointerId)) nmrCanvas.releasePointerCapture?.(pointerId);
      } catch {
        // Capture may already have been released by the browser.
      }
    }
  }

  function spectrumTouchAt(evt: PointerEvent): SpectrumTouch {
    const rect = nmrCanvas.getBoundingClientRect();
    const x = evt.clientX - rect.left;
    const y = evt.clientY - rect.top;
    return { x, y, startX: x, startY: y, clientX: evt.clientX, clientY: evt.clientY };
  }

  function updateSpectrumHover(evt: PointerEvent): void {
    const rect = nmrCanvas.getBoundingClientRect();
    const x = evt.clientX - rect.left;
    const ppm = Math.max(spectrumWindow.ppmMin, Math.min(spectrumWindow.ppmMax, ppmAtX(x, rect.width, spectrumWindow)));
    hoverPpm = ppm;
    const underPointer = multipletAt(x, evt.clientY - rect.top, rect.width, rect.height, ppm);
    nmrCanvas.style.cursor = underPointer === null ? "" : "pointer";
    hoveredMultiplet = selectedPeak ?? underPointer;
    const assignment = hoveredMultiplet === null ? null : target.assignments[hoveredMultiplet];
    $("hover-ppm-readout").textContent = assignment
      ? assignmentReadout(assignment, target.multiplets[assignment.multiplet])
      : `δ ${ppm.toFixed(2)} ppm`;
    renderSpectra();
  }

  function updateSpectrumDistance(touch: SpectrumTouch): void {
    spectrumMaxDistance = Math.max(spectrumMaxDistance, Math.hypot(touch.x - touch.startX, touch.y - touch.startY));
  }

  function panSpectrumTo(touch: SpectrumTouch, previousX: number): void {
    const starting = !spectrumPanning;
    if (starting && spectrumMaxDistance <= TAP_SLOP) return;
    spectrumPanning = true;
    const rect = nmrCanvas.getBoundingClientRect();
    const plotW = rect.width - PAD_LEFT - PAD_RIGHT;
    const dx = touch.x - (starting ? touch.startX : previousX);
    if (plotW > 0 && dx !== 0) {
      const span = spectrumWindow.ppmMax - spectrumWindow.ppmMin;
      setSpectrumWindow(panSpectrumWindow(spectrumWindow, dx * span / plotW, spectrumAxis(nucleus), minimumSpectrumSpan()));
    }
    suppressSpectrumClick = true;
    lastSpectrumTap = null;
    updateSpectrumHover({ clientX: touch.clientX, clientY: touch.clientY } as PointerEvent);
  }

  function openPeak(index: number, x: number, y: number, keyboard = false): void {
    if (!showsAssignments()) return;
    const assignment = target.assignments[index];
    if (!assignment || !target.multiplets[index]) return;
    selectedPeak = index;
    hoveredMultiplet = index;
    peakPopover.show((nucleus === "13C" ? explainCarbonPeak : explainPeak)(target.molecule, assignment, target.multiplets[index]), x, y, keyboard);
    renderSpectra();
  }

  function finishSpectrumTap(evt: PointerEvent, touch: SpectrumTouch): void {
    const rect = nmrCanvas.getBoundingClientRect();
    const index = multipletAt(touch.x, touch.y, rect.width, rect.height, ppmAtX(touch.x, rect.width, spectrumWindow));
    if (index !== null) {
      lastSpectrumTap = null;
      return;
    }
    const time = evt.timeStamp || win.performance.now();
    const previous = lastSpectrumTap;
    if (previous && time - previous.time >= 0 && time - previous.time <= 320 && Math.hypot(touch.x - previous.x, touch.y - previous.y) <= 24) {
      lastSpectrumTap = null;
      suppressSpectrumClick = true;
      resetSpectrumWindow();
      renderSpectra();
    } else {
      lastSpectrumTap = { time, x: touch.x, y: touch.y };
    }
  }

  listen(nmrCanvas, "pointerdown", (evt: PointerEvent) => {
    suppressSpectrumClick = false;
    if (evt.pointerType !== "touch") return;
    evt.preventDefault();
    if (spectrumSolveLocked()) {
      clearSpectrumGesture();
      return;
    }
    if (spectrumTouches.size >= 2) {
      ignoredSpectrumTouches.add(evt.pointerId);
      return;
    }
    if (spectrumTouches.size === 0) {
      spectrumPinch = null;
      spectrumHadPinch = false;
      spectrumPanning = false;
      spectrumMaxDistance = 0;
    }
    const touch = spectrumTouchAt(evt);
    spectrumTouches.set(evt.pointerId, touch);
    captureSpectrumPointer(evt);
    if (spectrumTouches.size === 2) {
      const [first, second] = [...spectrumTouches.values()];
      spectrumPinch = { window: spectrumWindow, firstX: first.x, secondX: second.x };
      spectrumHadPinch = true;
      spectrumPanning = false;
      lastSpectrumTap = null;
      suppressSpectrumClick = true;
      peakPopover.close();
      selectedPeak = null;
      hoveredMultiplet = null;
    }
  }, { passive: false });

  // His v17.7 pointer events for mouse and pen; touch adds only the spectrum's horizontal pinch and pan.
  listen(nmrCanvas, "pointermove", (evt: PointerEvent) => {
    if (evt.pointerType !== "touch") {
      updateSpectrumHover(evt);
      return;
    }
    evt.preventDefault();
    if (spectrumSolveLocked()) return;
    const current = spectrumTouches.get(evt.pointerId);
    if (!current) return;
    const touch = spectrumTouchAt(evt);
    touch.startX = current.startX;
    touch.startY = current.startY;
    spectrumTouches.set(evt.pointerId, touch);
    updateSpectrumDistance(touch);
    if (spectrumTouches.size === 2 && spectrumPinch) {
      const after = [...spectrumTouches.values()];
      const rect = nmrCanvas.getBoundingClientRect();
      const before = { firstX: spectrumPinch.firstX, secondX: spectrumPinch.secondX };
      const current = { firstX: after[0].x, secondX: after[1].x };
      setSpectrumWindow(pinchSpectrumWindow(spectrumPinch.window, before, current,
        { left: PAD_LEFT, width: rect.width - PAD_LEFT - PAD_RIGHT }, spectrumAxis(nucleus), minimumSpectrumSpan()));
      if (Math.abs(before.secondX - before.firstX) < MIN_PINCH_DISTANCE_PX
        || Math.abs(current.secondX - current.firstX) < MIN_PINCH_DISTANCE_PX) {
        spectrumPinch = { window: spectrumWindow, ...current };
      }
      suppressSpectrumClick = true;
      lastSpectrumTap = null;
      renderSpectra();
      return;
    }
    if (spectrumHadPinch || !isFullSpectrumWindow(spectrumWindow, spectrumAxis(nucleus))) {
      panSpectrumTo(touch, current.x);
    } else {
      updateSpectrumHover(evt);
    }
  }, { passive: false });

  function endSpectrumPointer(evt: PointerEvent, cancelled: boolean): void {
    if (ignoredSpectrumTouches.delete(evt.pointerId)) return;
    const current = spectrumTouches.get(evt.pointerId);
    if (!current) return;
    evt.preventDefault();
    if (cancelled) {
      suppressSpectrumClick = true;
      clearSpectrumGesture();
      renderSpectra();
      return;
    }
    const touch = spectrumTouchAt(evt);
    touch.startX = current.startX;
    touch.startY = current.startY;
    updateSpectrumDistance(touch);
    spectrumTouches.delete(evt.pointerId);
    if (spectrumTouches.size === 1) {
      spectrumPinch = null;
      spectrumPanning = spectrumHadPinch || !isFullSpectrumWindow(spectrumWindow, spectrumAxis(nucleus));
      suppressSpectrumClick = true;
      lastSpectrumTap = null;
      return;
    }
    if (!spectrumHadPinch && spectrumMaxDistance <= TAP_SLOP) finishSpectrumTap(evt, touch);
    else {
      suppressSpectrumClick = true;
      lastSpectrumTap = null;
    }
    spectrumPinch = null;
    spectrumHadPinch = false;
    spectrumPanning = false;
    spectrumMaxDistance = 0;
    renderSpectra();
  }
  listen(nmrCanvas, "pointerup", (evt: PointerEvent) => endSpectrumPointer(evt, false), { passive: false });
  listen(nmrCanvas, "pointercancel", (evt: PointerEvent) => endSpectrumPointer(evt, true), { passive: false });
  listen(nmrCanvas, "lostpointercapture", (evt: PointerEvent) => {
    if (spectrumTouches.has(evt.pointerId)) endSpectrumPointer(evt, true);
    else ignoredSpectrumTouches.delete(evt.pointerId);
  });
  cleanup.push(clearSpectrumGesture);

  listen(nmrCanvas, "pointerleave", () => {
    if (spectrumTouches.size > 0) return;
    hoverPpm = null;
    hoveredMultiplet = selectedPeak;
    nmrCanvas.style.cursor = "";
    $("hover-ppm-readout").textContent = "Hover spectrum for δ (ppm)";
    renderSpectra();
  });

  listen(nmrCanvas, "click", (evt: MouseEvent) => {
    if (suppressSpectrumClick) {
      suppressSpectrumClick = false;
      evt.preventDefault();
      evt.stopPropagation();
      return;
    }
    const rect = nmrCanvas.getBoundingClientRect();
    const x = evt.clientX - rect.left;
    const index = multipletAt(x, evt.clientY - rect.top, rect.width, rect.height, ppmAtX(x, rect.width, spectrumWindow));
    if (index !== null) { evt.stopPropagation(); openPeak(index, evt.clientX, evt.clientY); }
  });
  listen(spectrumResetButton, "click", () => {
    resetSpectrumWindow();
    renderSpectra();
  });
  listen(nmrCanvas, "keydown", (evt: KeyboardEvent) => {
    if (!showsAssignments()) return;
    const indices = target.assignments.flatMap((a, i) => a ? [i] : []);
    if (!indices.length) return;
    if (evt.key === "ArrowRight" || evt.key === "ArrowLeft") {
      evt.preventDefault();
      const previous = hoveredMultiplet;
      peakPopover.close();
      const current = indices.indexOf(previous ?? -1);
      hoveredMultiplet = indices[current < 0 ? (evt.key === "ArrowRight" ? 0 : indices.length - 1) : (current + (evt.key === "ArrowRight" ? 1 : -1) + indices.length) % indices.length];
      setSpectrumWindow(revealSpectrumPoint(spectrumWindow, target.multiplets[hoveredMultiplet].shift, spectrumAxis(nucleus), minimumSpectrumSpan()));
      $("hover-ppm-readout").textContent = assignmentReadout(target.assignments[hoveredMultiplet]!, target.multiplets[hoveredMultiplet]);
      renderSpectra();
    } else if (evt.key === "Enter" && hoveredMultiplet !== null) {
      evt.preventDefault();
      const rect = nmrCanvas.getBoundingClientRect();
      const hit = peakHits.find(h => h.multiplet === hoveredMultiplet);
      openPeak(hoveredMultiplet, rect.left + (hit?.box.x ?? 0), rect.top + (hit?.box.y ?? 0), true);
    }
  });

  // His toolbar selects ChemDraft's tools (an element button arms ChemDraft's element); the highlight follows the editor.
  for (const button of toolButtons) listen(button, "click", () => surface.selectTool(button.dataset.tool as DrawTool));
  listen($("btn-undo"), "click", () => surface.undo());
  listen($("btn-clear"), "click", () => surface.clear());
  listen($("btn-prev-problem"), "click", () => {
    if (currentProblemIndex > 0) {
      loadProblem(currentProblemIndex - 1, currentLevelIndex, -1);
    } else {
      const prevLevelIdx = (currentLevelIndex - 1 + levels.length) % levels.length;
      loadProblem(levels[prevLevelIdx].problems.length - 1, prevLevelIdx, -1);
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
    if (timerEnabled && timerMayRun()) runTimer();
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
    // A Mac's Ctrl-primary press opens the context menu; on Windows/Linux it remains an ordinary primary press.
    const mouse = !e.pointerType || e.pointerType === "mouse";
    const macContextClick = e.ctrlKey && shortcutPlatform === "macos" && mouse;
    if (mode !== "fragments" || (mouse && e.button !== undefined && e.button !== 0) || macContextClick) return;
    // A second pointer's press during a drag does nothing: the drag ends with its own pointer's release.
    if (fragmentDrag && e.pointerId !== fragmentDrag.pointerId) return;
    const { x: mx, y: my } = fragmentPointer(e);
    const startPan = () => {
      const at = { x: e.clientX, y: e.clientY };
      fragmentPan = { pointerId: e.pointerId, start: at, last: at, moved: false };
      capturePointer(e);
    };
    // Build mode: a press on the build piece, an open valence of it included, is the player's first action, after
    // which the match is scored (assembly.ts makeCurrent; a press on a tray card changes nothing).
    const pressed = assembly.buildAnchor === null ? null : assembly.hitTestOpenPort(mx, my)?.fragmentId ?? assembly.hitTestCluster(mx, my);
    if (pressed !== null && assembly.makeCurrent(pressed)) {
      recomputeAndRenderAll();
      if (isMatched) return;
    }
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
        revealCurrentPiece();
      } else {
        // Refused (assembly.notice says why); the drawing is as it was.
        showClickNotice(assembly.notice);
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
        // After the first join, a tap or a drag makes the piece under the pointer the current one: it is
        // predicted and checked now. Before it, nothing happens, except on a card with no open valence (a
        // finished structure, which may be the answer already: benzene dealt as benzene alone).
        if (assembly.makeCurrent(fragmentId)) recomputeAndRenderAll();
      } else {
        startPan();
      }
      return;
    }
    // Any open valence joins any other. Nothing anywhere can be joined, broken or undone: say so at once
    // (clicking the selected valence again still cancels it).
    const again = !!selectedPort && selectedPort.fragmentId === hit.fragmentId && selectedPort.portId === hit.portId;
    if (!again && deadEnd()) {
      selectedPort = hit;
      showClickNotice(deadEndNotice());
      renderDrawing();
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
    // Card to card, piece to piece, or two valences of one piece (a ring closes): the joined piece becomes the
    // current one.
    if (assembly.join(selectedPort, hit, fragmentView())) {
      selectedPort = null;
      recomputeAndRenderAll();
      revealCurrentPiece();
    } else {
      // Refused: the click notice says why (already bonded, different orders, same atom, no layout); the drawing
      // is as it was. Two valences in the tray (build mode): the second becomes the selected one, so the next click
      // on the build piece can finish the join.
      if (assembly.notice === BUILD_AREA_JOIN_NOTICE) selectedPort = hit;
      else if (assembly.notice !== null) selectedPort = null;
      showClickNotice(assembly.notice);
      renderDrawing();
    }
  });

  const beyondTap = (gesture: { start: Point }, e: PointerEvent) => Math.hypot(e.clientX - gesture.start.x, e.clientY - gesture.start.y) > TAP_SLOP;
  /** End of a press off the ports: a tap (no movement past TAP_SLOP) cancels the selected port. */
  const endPress = (moved: boolean, released: boolean) => {
    if (moved || !released || !selectedPort) return;
    selectedPort = null;
    renderDrawing();
  };
  const moveFragmentDrag = (e: PointerEvent) => {
    // A mouse can lose its release outside the window; a move with no button held ends the gesture like pointerup.
    if (e.pointerType === "mouse" && e.buttons === 0) {
      endFragmentDrag(e, true);
      return;
    }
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
  const endFragmentDrag = (e: PointerEvent, released = e.type === "pointerup") => {
    if (fragmentPan && e.pointerId === fragmentPan.pointerId) {
      const { moved } = fragmentPan;
      fragmentPan = null;
      endPress(moved, released);
      return;
    }
    if (!fragmentDrag || e.pointerId !== fragmentDrag.pointerId) return;
    const { moved, fragmentId } = fragmentDrag;
    fragmentDrag = null;
    fragmentViewport.style.cursor = breakBondMode ? "crosshair" : "grab";
    if (assembly.buildAnchor !== null) {
      // Build mode: each card back in its zone (assembly.ts endDrag), with the hint for a card dropped in the build area.
      assembly.endDrag(fragmentId, fragmentView());
      showClickNotice(assembly.notice);
    }
    renderDrawing();
    endPress(moved, released);
    // A switch of the setting or the window waited for the drag to end.
    followBuildArea();
  };
  listen(win, "pointermove", moveFragmentDrag);
  listen(win, "pointerup", endFragmentDrag);
  listen(win, "pointercancel", endFragmentDrag);
  // Only the viewport's own capture: the event bubbles up from its children too.
  listen(fragmentViewport, "lostpointercapture", (e: PointerEvent) => {
    if (e.target === fragmentViewport) endFragmentDrag(e, false);
  });
  // The canvases under and over the viewport follow its scroll.
  listen(fragmentViewport, "scroll", () => {
    if (shownMode() === "fragments") renderDrawing();
  });
  // A short window scrolls the workspace: the click notice stays in the part of it seen.
  listen(workspace, "scroll", placeClickNotice);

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

  /* Question banks: read as data (structuresFile.ts), never executed. */
  const bankNotice = $("bank-notice");
  /** Show what a bank left out or flagged (or why it could not be read); hidden when there is nothing. */
  function showBankNotice(title: string | null, lines: readonly string[] = []): void {
    bankNotice.classList.toggle("hidden", title === null);
    $("bank-notice-title").textContent = title ?? "";
    const shown = lines.slice(0, BANK_NOTICE_LINES).map(line => {
      const item = doc.createElement("li");
      item.textContent = line;
      return item;
    });
    if (lines.length > BANK_NOTICE_LINES) {
      const more = doc.createElement("li");
      more.textContent = `…and ${lines.length - BANK_NOTICE_LINES} more`;
      shown.push(more);
    }
    $("bank-notice-list").replaceChildren(...shown);
    relayoutFragments();
  }
  listen($("btn-dismiss-bank-notice"), "click", () => showBankNotice(null));

  function showBankNotices(): void {
    const count = bankNotices.length;
    showBankNotice(count === 0 ? null : `${bankSource ?? "The question bank"}: ${count} entr${count === 1 ? "y" : "ies"} left out or flagged`, bankNotices);
  }

  /** His applyStructuresBankData: the bank's levels, default time limit and grace period, from its first problem. */
  function applyBank(bank: StructuresBank, labelText: string, source: string): void {
    levels = bank.levels;
    defaultTimeSec = bank.defaultTimeSec ?? DEFAULT_PROBLEM_TIME_SEC;
    gracePeriodSec = bank.gracePeriodSec ?? TIMER_GRACE_PERIOD_SEC;
    // A long name is cut short with an ellipsis (markup.ts); the whole name is its tooltip.
    const label = $("loaded-bank-label");
    label.textContent = labelText;
    label.title = source;
    bankSource = source;
    bankNotices = [...bank.notices];
    showBankNotices();
    currentLevelIndex = 0;
    populateLevelDropdown();
    loadProblem(0, 0);
  }

  const fileInput = $<HTMLInputElement>("structures-file-input");
  listen($("btn-load-structures"), "click", () => {
    fileInput.click();
  });
  listen(fileInput, "change", async () => {
    const file = fileInput.files?.[0];
    if (!file) return;
    try {
      const bank = parseStructuresFile(await readFileText(file));
      if (disposed) return;
      bankChosen = true;
      applyBank(bank, file.name, file.name);
    } catch (err) {
      win.alert(`Failed to load structures file: ${(err as Error).message}`);
    }
    fileInput.value = "";
  });

  /**
   * His v17.7 boot: a structures.js beside the page replaces the built-in bank before the first problem
   * starts. Read as data once the page is up; the splash screen holds the first problem's clock until it
   * has been read (BANK_WAIT_MS at most: after that the built-in bank plays, and a late file is applied only
   * over a puzzle not in progress). Never over a bank the player loaded.
   */
  async function autoLoadBank(): Promise<void> {
    const load = options.loadBankText;
    if (!load) return;
    let text: string | null;
    try {
      text = await load(bankRead.signal);
    } catch (err) {
      // Skipped (Start Now) or disposed: nothing to say.
      if (bankRead.signal.aborted) return;
      // Too large to read: say so. Otherwise there is no structures.js to be had (offline, file:// page).
      if (err instanceof StructuresFileError && !disposed && !bankChosen) {
        showBankNotice("structures.js beside the page could not be loaded; the built-in problems are used.", [err.message]);
      }
      return;
    }
    if (text === null || disposed || bankChosen || bankRead.signal.aborted) return;
    let bank: StructuresBank;
    try {
      bank = parseStructuresFile(text);
    } catch (err) {
      showBankNotice("structures.js beside the page could not be loaded; the built-in problems are used.", [(err as Error).message]);
      return;
    }
    if (puzzleInProgress()) {
      showBankNotice("structures.js was found but not loaded, so as not to discard the puzzle in progress. Load it with Load structures.js.");
      return;
    }
    applyBank(bank, "structures.js loaded", "structures.js");
  }

  // In Fragments mode no copy, cut or paste reaches the hidden editor (ChemDraft listens on the window):
  // a capture listener on the window runs before every other listener. A text field keeps its own native
  // paste (the default action is left alone).
  for (const type of ["copy", "cut", "paste"]) {
    listen(win, type, (e: Event) => {
      if (mode === "fragments") e.stopImmediatePropagation();
    }, { capture: true });
  }

  // The click notice lives until the player's next action (clickNoticeText): any press on the page (a second
  // finger's too), a bare click on a control, a key on a select, Escape, Ctrl/Cmd+Z, or Enter/Space on a button or
  // checkbox clears it in the capture phase, before the action's own handler, which may set a new one, and before
  // any handler that returns early. A viewport's click is not a control's, so the press that set the notice keeps it.
  listen(doc.body, "pointerdown", clearClickNotice, { capture: true });
  listen(doc.body, "click", (e: MouseEvent) => {
    const target = e.target as Element | null;
    if (target?.closest?.("button, input, select")) clearClickNotice();
  }, { capture: true });
  listen(win, "keydown", (e: KeyboardEvent) => {
    const target = e.target as HTMLInputElement | null;
    const pressed = target?.tagName === "SELECT" || ((e.key === "Enter" || e.key === " ") &&
      (target?.tagName === "BUTTON" || target?.type === "checkbox"));
    if (pressed || e.key === "Escape" || ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z")) clearClickNotice();
  }, { capture: true });

  // Registered before the editor mounts, so it runs before ChemDraft's canvas keys: in Draw mode it takes
  // Mark's tool keys (1, 2, 3, E: markToolForKey) and leaves every other key to ChemDraft (its tool keys,
  // hover hotkeys, Cmd/Ctrl+Z); in Fragments mode it keeps every key from the hidden editor.
  listen(win, "keydown", (e: KeyboardEvent) => {
    if (mode === "draw") {
      const tool = markToolForKey(e);
      if (!tool) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      surface.selectTool(tool);
      return;
    }
    e.stopImmediatePropagation();
    const targetEl = e.target as HTMLElement | null;
    if (targetEl && (targetEl.tagName === "SELECT" || targetEl.tagName === "INPUT" || targetEl.tagName === "TEXTAREA")) return;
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
  });

  // A resize lays the page out again: fragments still where the deal put them are dealt again for the new
  // viewport (applyFragmentLayout); of the rest, any the new viewport does not show whole go to the nearest free
  // place in view, and the others stay put.
  listen(win, "resize", () => {
    syncPhoneSurfaces();
    if (shownMode() === "fragments") applyFragmentLayout();
    else {
      clearFragmentLayout();
      applyDrawSpectrumHeight();
    }
    updateRemainingFormulaHUD();
    renderDrawing();
    renderSpectra();
    updateToolbar();
    optionsPanel.refresh();
    // The build area is offered from a window width: the board follows the window live.
    followBuildArea();
  });
  // Whatever changes the size of the toolbar, the notices or the card lays the page out again.
  const ResizeObserverClass = (win as Window & { ResizeObserver?: typeof ResizeObserver }).ResizeObserver;
  if (ResizeObserverClass) {
    const observer = new ResizeObserverClass(() => relayoutFragments());
    for (const element of [hudRight, $("fragment-toolbar"), modeSwitch, workspace]) observer.observe(element);
    cleanup.push(() => observer.disconnect());
    // The options panel is placed again whenever the spectrum (its solve growth) or the header changes size.
    const optionsObserver = new ResizeObserverClass(() => optionsPanel.reposition());
    for (const element of [spectrumPanel, $("btn-options").closest("header") ?? $("btn-options")]) optionsObserver.observe(element);
    cleanup.push(() => optionsObserver.disconnect());
  }
  // A short Fragments workspace scrolls the spectrum under it.
  listen(workspace, "scroll", () => optionsPanel.reposition());

  /* ------------------------------------------------------------------ */
  /* Splash screen                                                       */
  /* ------------------------------------------------------------------ */
  function dismissSplashScreen(): void {
    const splash = $("splash-screen");
    if (splash.dataset.dismissed === "true") return;
    // His page read structures.js before its first problem: the problem starts once it has been read.
    if (bankPending) {
      dismissWanted = true;
      return;
    }
    splash.dataset.dismissed = "true";
    splashDismissed = true;
    ($("btn-how-to-play") as HTMLButtonElement).disabled = false;
    splash.classList.add("opacity-0", "pointer-events-none");
    tutorial.showFirstRun();
    // The first problem's timer starts as the splash screen fades out, or once the editor has loaded.
    startProblemTimer(problemTimeLimit(target.problem, defaultTimeSec));
    setTimeout(() => splash.classList.add("hidden"), 500);
  }

  /** Mark dismissed his splash after 3 s; it now also waits (up to 15 s) for the model download. */
  function maybeAutoDismissSplash(): void {
    if (options.autoDismissSplash === false || splashDismissed) return;
    const elapsed = win.performance.now() - shownAt;
    if (elapsed >= SPLASH_MAX_MS || (elapsed >= SPLASH_MIN_MS && modelStatus.state !== "loading")) dismissSplashScreen();
  }
  /**
   * Start Now. While ./structures.js is still being read the button says so ("Loading puzzles…"); pressed
   * then, the read is abandoned and the built-in bank, already dealt, starts at once.
   */
  function skipSplash(): void {
    if (bankPending) {
      bankRead.abort();
      bankPending = false;
      dismissWanted = false;
      showBankWaiting();
    }
    dismissSplashScreen();
  }
  function showBankWaiting(): void {
    const button = $("btn-skip-splash");
    button.textContent = bankPending ? LOADING_PUZZLES_TEXT : START_NOW_TEXT;
    if (bankPending) button.setAttribute("aria-busy", "true");
    else button.removeAttribute("aria-busy");
  }
  listen($("btn-skip-splash"), "click", skipSplash);
  if (options.autoDismissSplash !== false) {
    const splashTimers = [setTimeout(maybeAutoDismissSplash, SPLASH_MIN_MS), setTimeout(maybeAutoDismissSplash, SPLASH_MAX_MS)];
    cleanup.push(() => splashTimers.forEach(clearTimeout));
  }

  renderNucleusTexts(doc, nucleus, fieldMhz);
  cleanup.push(bindNucleusToggle(doc, () => nucleus, setNucleus));
  populateLevelDropdown();
  showMode(mode);
  loadProblem(0, 0);
  renderModelStatus();
  updateToolbar();
  const releaseSplash = () => {
    if (!bankPending) return;
    bankPending = false;
    if (disposed) return;
    showBankWaiting();
    if (dismissWanted) dismissSplashScreen();
  };
  showBankWaiting();
  const autoLoaded = autoLoadBank().finally(releaseSplash);
  if (bankPending) {
    const bankWait = setTimeout(releaseSplash, BANK_WAIT_MS);
    cleanup.push(() => clearTimeout(bankWait));
  }

  return {
    surface,
    assembly,
    loadProblem,
    setMode,
    dismissSplashScreen,
    refresh: recomputeAndRenderAll,
    bankLoaded: autoLoaded,
    buildAreaWanted,
    dispose() {
      disposed = true;
      bankRead.abort();
      stopProblemTimer();
      clearTimeout(nextButtonTimer);
      clearTimeout(celebrationDelay);
      cancelGlideWait();
      if (liveTimer !== undefined) clearTimeout(liveTimer);
      liveAbort?.abort();
      targetAbort?.abort();
      if (overlayAnimId !== null) win.cancelAnimationFrame(overlayAnimId);
      if (confettiAnimId !== null) win.cancelAnimationFrame(confettiAnimId);
      if (fieldRedrawId !== null) win.cancelAnimationFrame(fieldRedrawId);
      for (const remove of cleanup) remove();
      surface.dispose();
      predictor.close();
    }
  };
}
