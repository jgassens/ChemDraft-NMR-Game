import type { ChemDraftDocument } from "@chemdraft/chem-core";
import {
  CODE_TOLERANCES, MEASURED_TOLERANCES, decodePuzzleCode, encodePuzzleCode, GAME_RULES_VERSION,
  getStarterPuzzle, hashPredictionInput, looksLikePuzzleCode, loneStereocentreStereoFreeIdCode, matchesHashes, NUCLEI,
  nucleusLabel, oclIdCode, parsePeakList, predictionInputIdCode, predictionToSpectra, randomSalt, roundSpectrum,
  scoredWithLegacyPipeline, scoreSpectra, STARTER_PUZZLES, starterLabel, type Nucleus, type Puzzle
} from "@nmr-game/core";
import { predictorIdOf, restrictPredictorId } from "@nmr-game/core/predictor";
import { documentContentChanged } from "../documentContentChanged";
import { activeMoleculePage } from "../plugins/selectionSnapshot";
import { inspectDrawing, readGameDrawing, type GameDrawing } from "./gameDrawing";
import { markGameEdit, markGamePrediction, trackGamePrediction } from "./gamePerformance";
import { peakLabel, predictionSnapshot, type GameSnapshot, type GameStatus } from "./gameSnapshot";
import {
  migrateLegacyProgress, readGameValue, readLegacySave, STORAGE_KEYS, writeGameValue,
  type LegacySave, type StorageProvider
} from "./gameStorage";
import { createPredictionWorker } from "./predictionClient";
import type { GamePredictorWorker, ModelUpdate } from "./predictionProtocol";
import { buildPlayOrder, isPlaySeed, newPlaySeed, playPosition, stepPlayOrder, type PlayOrder, type ReplayOrders } from "./progression";

const DEBOUNCE_MS = 250;
const MAX_PEAK_LIST_TEXT = 128 * 1024;

interface GameProgress {
  /** Flat index of the current starter, or of the starter to resume after a pasted target. */
  starterIndex: number;
  /** Raw input is revalidated with the original parser on restore. */
  text?: string;
  moves: number;
  solvedInMoves: number | null;
  givenUp: boolean;
  /** Seed of this playthrough's per-level replay orders. */
  seed: number;
  /** The per-level replay orders this playthrough uses, saved so a reload keeps them. */
  orders: ReplayOrders;
}

/** Shared drawing contract: a drawing the reader converted lossily cannot be checked as an answer. */
interface LossyReport {
  kind: "lossy";
  reason: string;
}

/** Shared snapshot contract: present only when the live predictor differs from the target's. */
type PredictorNote = { target: string; live: string };
type SnapshotPatch = Partial<GameSnapshot> & { predictorNote?: PredictorNote };

interface Options {
  clearDrawing: (document: ChemDraftDocument) => ChemDraftDocument;
  storage?: StorageProvider;
  createWorker?: typeof createPredictionWorker;
  inspect?: typeof inspectDrawing;
  readDrawing?: (document: ChemDraftDocument) => ReturnType<typeof readGameDrawing>;
  starterCodes?: readonly string[];
  /** Seeds new playthroughs. */
  random?: () => number;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function readTarget(text: string): Promise<Puzzle> {
  if (looksLikePuzzleCode(text)) return decodePuzzleCode(text);
  if (text.length > MAX_PEAK_LIST_TEXT) throw new Error("The measured peak list is too long.");
  return Promise.resolve(parsePeakList(text));
}

const LOSSY_FALLBACK = "This drawing changed when it was converted, so it cannot be checked as the answer.";

/**
 * The reader's result is read structurally, so the lossy report is honoured whether it is the result
 * itself (by kind or status), nested under `lossy`, or carried on the drawing.
 */
type ReaderResult = { kind?: unknown; status?: unknown; reason?: unknown; lossy?: unknown; drawing?: unknown; message?: unknown };
const NOT_READY: readonly GameStatus[] = ["empty", "tooMany", "unsupported"];

function lossyReport(source: unknown, depth = 0): LossyReport | undefined {
  const value = source as ReaderResult | null | undefined;
  if (!value || typeof value !== "object" || depth > 2) return undefined;
  if (value.kind === "lossy" || value.status === "lossy") {
    return { kind: "lossy", reason: typeof value.reason === "string" && value.reason.trim() ? value.reason : LOSSY_FALLBACK };
  }
  return lossyReport(value.lossy, depth + 1) ?? lossyReport((value.drawing as ReaderResult | undefined)?.lossy, depth + 1);
}

/** The drawing to score: a ready drawing, or the drawing a lossy report still carries. */
function drawingToScore(source: unknown, lossy: LossyReport | undefined): GameDrawing | undefined {
  const value = source as ReaderResult | null | undefined;
  if (!value || (value.status !== "ready" && !lossy)) return undefined;
  const drawing = value.drawing as GameDrawing | undefined;
  return drawing && typeof drawing === "object" && drawing.structure ? drawing : undefined;
}

function readerMessage(source: unknown): string | undefined {
  const message = (source as ReaderResult | null | undefined)?.message;
  return typeof message === "string" ? message : undefined;
}

function legacyIdentity(drawing: GameDrawing): string | undefined {
  try {
    return oclIdCode(drawing.structure);
  } catch {
    return undefined;
  }
}

/** The structure the predictor is given for the drawing (current-rules codes match on it); see identity.ts. */
function inputIdentity(drawing: GameDrawing): string | undefined {
  try {
    return predictionInputIdCode(drawing.structure);
  } catch {
    return undefined;
  }
}

/** For a code's b6bb150 racemic hash: the drawing's constitution, if its only stereo element is one stereocentre. */
function loneStereocentreIdentity(drawing: GameDrawing): string | undefined {
  try {
    return loneStereocentreStereoFreeIdCode(drawing.structure);
  } catch {
    return undefined;
  }
}

export class GameController {
  private readonly clearDrawing: Options["clearDrawing"];
  private readonly storage: StorageProvider;
  private readonly starterCodes: readonly string[];
  private readonly createWorker: NonNullable<Options["createWorker"]>;
  private readonly inspect: NonNullable<Options["inspect"]>;
  private readonly readDrawing: NonNullable<Options["readDrawing"]>;
  private readonly random: () => number;
  private readonly bundled: boolean;
  private readonly listeners = new Set<() => void>();
  private snapshot: GameSnapshot;
  private progress: GameProgress;
  private puzzle: Puzzle | undefined;
  private document: ChemDraftDocument | undefined;
  private tabId: string | undefined;
  private worker: GamePredictorWorker | undefined;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private run: AbortController | undefined;
  private teacherRun: AbortController | undefined;
  private puzzleVersion = 0;
  private loadingTarget = false;
  private movePending = false;
  private pendingEdit: number | undefined;
  /** The plugin build's save, waiting for the first restore to migrate it. */
  private legacy: LegacySave | undefined;

  constructor(options: Options) {
    this.clearDrawing = options.clearDrawing;
    this.storage = options.storage ?? (() => globalThis.localStorage);
    this.starterCodes = options.starterCodes ?? STARTER_PUZZLES.codes;
    this.createWorker = options.createWorker ?? createPredictionWorker;
    this.inspect = options.inspect ?? inspectDrawing;
    this.readDrawing = options.readDrawing ?? readGameDrawing;
    this.random = options.random ?? Math.random;
    this.bundled = this.starterCodes === STARTER_PUZZLES.codes;
    const stored = readGameValue(this.storage, STORAGE_KEYS.progress);
    const saved = stored && typeof stored === "object" ? stored as Partial<GameProgress> : undefined;
    // Migrate the plugin build's save once: only while this build has saved no progress of its own.
    if (stored === undefined) this.legacy = readLegacySave(this.storage);
    if (this.legacy?.introSeen && readGameValue(this.storage, STORAGE_KEYS.intro) === undefined) {
      writeGameValue(this.storage, STORAGE_KEYS.intro, true);
    }
    const index = saved?.starterIndex ?? 0;
    const savedMoves = saved?.moves;
    const moves = typeof savedMoves === "number" && Number.isSafeInteger(savedMoves) && savedMoves >= 0 ? savedMoves : 0;
    const solved = saved?.solvedInMoves;
    const seed = isPlaySeed(saved?.seed) ? saved.seed : newPlaySeed(this.random);
    this.progress = {
      starterIndex: Number.isInteger(index) && index >= 0 && index < this.starterCodes.length ? index : 0,
      text: typeof saved?.text === "string" ? saved.text : undefined,
      moves,
      solvedInMoves: typeof solved === "number" && Number.isSafeInteger(solved) && solved > 0 && solved <= moves ? solved : null,
      givenUp: saved?.givenUp === true,
      seed,
      orders: buildPlayOrder(this.starterCodes.length, this.bundled, seed, saved?.orders).orders
    };
    // A first visit starts at the beginning of this playthrough's order.
    if (!saved) this.progress.starterIndex = this.playOrder().sequence[0] ?? 0;
    this.snapshot = {
      status: "starting", puzzle: null, prediction: null, score: null, solved: false,
      moves: this.progress.moves, solvedInMoves: this.progress.solvedInMoves, givenUp: this.progress.givenUp,
      modelLoadState: "idle",
      showIntro: readGameValue(this.storage, STORAGE_KEYS.intro) !== true && this.legacy?.introSeen !== true, errors: {}
    };
  }

  getSnapshot = (): GameSnapshot => this.snapshot;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  connect(): void {
    if (this.snapshot.modelLoadState === "idle") this.startModel();
  }

  /** Receive committed document updates. View changes and selection on the same page leave a run alone. */
  setDocument(document: ChemDraftDocument, tabId = document.id): void {
    const previous = this.document;
    const changed = !previous || this.tabId !== tabId ||
      activeMoleculePage(previous)?.id !== activeMoleculePage(document)?.id || documentContentChanged(previous, document);
    this.document = document;
    this.tabId = tabId;
    if (!changed) return;

    if (previous) this.pendingEdit = markGameEdit();
    this.schedule(previous !== undefined || this.puzzle !== undefined);
    if (!this.puzzle && !this.loadingTarget) void this.restore();
  }

  disconnect(): void {
    this.puzzleVersion++;
    this.loadingTarget = false;
    this.cancelRuns();
    this.pendingEdit = undefined;
    this.document = undefined;
    this.worker?.close();
    this.worker = undefined;
    this.publish({ modelLoadState: "idle", modelProgress: undefined });
  }

  /** Open the starter at `position` in this playthrough's order (the snapshot's `puzzle.index`). */
  setPuzzle = async (position: number): Promise<boolean> => {
    if (!Number.isInteger(position) || position < 0 || position >= this.starterCodes.length) {
      this.setError("puzzle", "Choose a starter puzzle in the list.");
      return false;
    }
    return this.openStarter(this.playOrder().sequence[position]);
  };

  /** Follow the play order: each level in its saved replay order, levels in difficulty order. */
  next = (): Promise<boolean> => this.openStarter(stepPlayOrder(this.playOrder(), this.progress.starterIndex, 1));

  previous = (): Promise<boolean> => this.openStarter(stepPlayOrder(this.playOrder(), this.progress.starterIndex, -1));

  loadFromText = async (text: string): Promise<boolean> => {
    const trimmed = text.trim();
    if (!trimmed) {
      this.setError("puzzle", "Paste a puzzle code or a measured peak list.");
      return false;
    }
    return this.openTarget({ ...this.progress, text: trimmed, moves: 0, solvedInMoves: null, givenUp: false });
  };

  /**
   * Load the model again after a failure, in a fresh worker. A worker keeps module state for its life
   * (a failed chunk import, ONNX Runtime's failed WebAssembly initialization), so reusing it could
   * replay the cached failure. The new worker prepares its own lookup tables; a drawing being scored
   * is scored again there without counting another move.
   */
  retryModel = (): void => {
    if (this.snapshot.modelLoadState !== "unavailable") return;
    const rerun = this.snapshot.status === "pending" && this.timer === undefined && this.run !== undefined;
    const previous = this.worker;
    this.worker = undefined;
    if (rerun) this.schedule(false, true);
    previous?.close();
    this.startModel();
  };

  giveUp = (): void => {
    if (!this.puzzle) return;
    this.progress.givenUp = true;
    this.saveProgress();
    this.publish({ givenUp: true });
    this.schedule(true);
  };

  /** Start a new playthrough: a new seed, so every level gets a new replay order. */
  resetProgress = async (): Promise<boolean> => {
    const seed = newPlaySeed(this.random);
    const order = buildPlayOrder(this.starterCodes.length, this.bundled, seed);
    return this.openTarget({
      starterIndex: order.sequence[0] ?? 0, moves: 0, solvedInMoves: null, givenUp: false, seed, orders: order.orders
    });
  };

  dismissIntro = (): void => {
    writeGameValue(this.storage, STORAGE_KEYS.intro, true);
    this.publish({ showIntro: false });
  };

  makePuzzleCodeFromDrawing = async (): Promise<{ code: string; warnings: GamePredictionWarnings } | null> => {
    this.teacherRun?.abort();
    const controller = new AbortController();
    const { signal } = controller;
    this.teacherRun = controller;
    this.setError("teacher", undefined);
    try {
      const source: unknown = this.document ? this.readDrawing(this.document) : undefined;
      // A puzzle code stores the answer's hashes, so it must never come from a lossy conversion.
      const lossy = lossyReport(source);
      if (lossy) throw new Error(lossy.reason);
      const drawing = drawingToScore(source, undefined);
      if (!drawing) {
        throw new Error(readerMessage(source) ?? "Draw exactly one molecule on the active page to make a puzzle.");
      }
      const predicted = await this.predict(drawing, NUCLEI, signal);
      signal.throwIfAborted();
      const spectra = predictionToSpectra(predicted.result, NUCLEI).filter(spectrum => spectrum.peaks.length);
      if (!spectra.length) throw new Error("The predictor found no ¹H or ¹³C peaks for this drawing.");
      const inspected = await this.readIdentity(drawing, signal);
      // The answer is the structure the predictor was given: a drawing solves the code exactly when its own
      // prediction input is the same, so it always gets the answer's spectrum.
      const inputId = inputIdentity(drawing);
      if (inputId === undefined) throw new Error("The drawing's structure could not be identified.");
      const salt = randomSalt();
      const hashes = { predictionInput: await hashPredictionInput(salt, inputId) };
      const code = await encodePuzzleCode({
        spectra, salt, hashes, formula: inspected?.formula, rules: GAME_RULES_VERSION,
        predictor: predictorIdOf(predicted.result, spectra.map(spectrum => spectrum.nucleus))
      });
      signal.throwIfAborted();
      return { code, warnings: predictionSnapshot(drawing, predicted, NUCLEI).warnings };
    } catch (error) {
      if (!signal.aborted) this.setError("teacher", errorMessage(error));
      return null;
    } finally {
      if (this.teacherRun === controller) this.teacherRun = undefined;
    }
  };

  private async restore() {
    if (this.legacy) {
      const legacy = this.legacy;
      const version = this.puzzleVersion;
      this.loadingTarget = true;
      try {
        const migrated = await migrateLegacyProgress(legacy, this.starterCodes.length);
        // A puzzle the student opened meanwhile wins over the migrated one. A disconnect meanwhile
        // (React Strict Mode replays the mount effect) keeps the save for the next restore.
        if (version !== this.puzzleVersion) return;
        this.progress = { ...this.progress, ...migrated };
        this.legacy = undefined;
      } finally {
        if (version === this.puzzleVersion) this.loadingTarget = false;
      }
    }
    const version = this.puzzleVersion + 1;
    if (await this.openTarget(this.progress, true) || version !== this.puzzleVersion || !this.document) return;
    await this.openTarget({
      ...this.progress, starterIndex: this.playOrder().sequence[0] ?? 0, text: undefined,
      moves: 0, solvedInMoves: null, givenUp: false
    }, true);
  }

  private playOrder(progress: GameProgress = this.progress): PlayOrder {
    return buildPlayOrder(this.starterCodes.length, this.bundled, progress.seed, progress.orders);
  }

  private openStarter(starterIndex: number): Promise<boolean> {
    return this.openTarget({ ...this.progress, starterIndex, text: undefined, moves: 0, solvedInMoves: null, givenUp: false });
  }

  private async openTarget(progress: GameProgress, restoring = false): Promise<boolean> {
    const version = ++this.puzzleVersion;
    this.loadingTarget = true;
    try {
      const starter = progress.text === undefined ? progress.starterIndex : null;
      const puzzle = starter === null
        ? await readTarget(progress.text!)
        : this.bundled ? (await getStarterPuzzle(starter))! : await decodePuzzleCode(this.starterCodes[starter]);
      if (version !== this.puzzleVersion) return false;
      const { level, levelName, name } = puzzle;
      const place = starter === null ? undefined : playPosition(this.playOrder(progress), starter);
      // The snapshot's index is the position in this playthrough, so the first and last problems,
      // and "Next level", follow the play order rather than the bank's flat order.
      const index = place?.position ?? null;
      if (!restoring) {
        this.cancelRuns();
        this.movePending = false;
        this.pendingEdit = undefined;
        // Adopt the committed blank document before publishing the new target. React will
        // deliver the same document through setDocument once the editor renders its change.
        if (this.document) this.document = this.clearDrawing(this.document);
      }
      this.puzzle = puzzle;
      this.progress = progress;
      // Saved progress of this build's own supersedes the plugin build's save.
      this.legacy = undefined;
      this.saveProgress();
      this.publish({
        status: restoring ? "starting" : "empty",
        prediction: null, score: null,
        puzzle: {
          kind: puzzle.kind, index, total: this.starterCodes.length, formulaHint: puzzle.formula,
          id: puzzle.salt,
          level, levelName, name,
          levelPosition: place?.levelPosition,
          endsLevel: place?.endsLevel ?? false,
          predictorId: puzzle.predictor,
          label: index === null ? (puzzle.kind === "code" ? "Pasted puzzle" : "Measured peak list")
            : starterLabel(index, this.starterCodes.length),
          target: puzzle.spectra.map(({ nucleus, peaks }) => ({
            nucleus,
            label: `${puzzle.kind === "code" ? "Predicted" : "Measured"} target · ${nucleusLabel(nucleus)}`,
            peaks: peaks.map(peak => ({ ...peak, label: peakLabel(nucleus, peak) }))
          }))
        },
        moves: progress.moves, solved: false, solvedInMoves: progress.solvedInMoves, givenUp: progress.givenUp,
        errors: {}
      });
      if (restoring) this.schedule(false);
      return true;
    } catch (error) {
      if (version === this.puzzleVersion) this.setError("puzzle", errorMessage(error));
      return false;
    } finally {
      if (version === this.puzzleVersion) this.loadingTarget = false;
    }
  }

  private saveProgress(): void {
    writeGameValue(this.storage, STORAGE_KEYS.progress, this.progress);
  }

  private setError(key: keyof GameSnapshot["errors"], value: string | undefined): void {
    if (this.snapshot.errors[key] !== value) this.publish({ errors: { ...this.snapshot.errors, [key]: value } });
  }

  private publish(patch: SnapshotPatch): void {
    const snapshot: GameSnapshot & { predictorNote?: PredictorNote } = { ...this.snapshot, ...patch };
    // The note describes the displayed prediction, so it leaves with it.
    if (!snapshot.prediction || ("predictorNote" in patch && patch.predictorNote === undefined)) delete snapshot.predictorNote;
    this.snapshot = snapshot;
    for (const listener of this.listeners) listener();
  }

  private cancelRuns(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
    this.run?.abort();
    this.teacherRun?.abort();
  }

  private schedule(countMove: boolean, modelRefresh = false): void {
    if (modelRefresh) this.run?.abort();
    else this.cancelRuns();
    this.movePending ||= countMove;
    const { document, puzzle } = this;
    if (!document || !puzzle) return;
    if (!modelRefresh) this.publish({
      status: "pending", score: null, prediction: null, solved: false,
      errors: { ...this.snapshot.errors, drawing: undefined, teacher: undefined }
    });
    const controller = new AbortController();
    this.run = controller;
    const edit = this.pendingEdit;
    this.timer = setTimeout(() => {
      this.timer = undefined;
      void this.scoreDrawing(document, puzzle, controller.signal, edit);
    }, modelRefresh ? 0 : DEBOUNCE_MS);
  }

  private getWorker(): GamePredictorWorker {
    if (this.worker) return this.worker;
    // Callbacks from a worker that has since been replaced or closed are ignored.
    const worker: GamePredictorWorker = this.createWorker(update => {
      if (this.worker === worker) this.onModelUpdate(update);
    }, () => {
      if (this.worker !== worker) return;
      this.worker = undefined;
      this.publish({ modelLoadState: "unavailable", modelProgress: undefined });
    });
    return this.worker = worker;
  }

  private startModel(): void {
    this.publish({ modelLoadState: "loading", modelProgress: undefined });
    try {
      this.getWorker().loadModel();
    } catch {
      this.worker?.close();
      this.worker = undefined;
      this.publish({ modelLoadState: "unavailable" });
    }
  }

  private onModelUpdate = (update: ModelUpdate): void => {
    if (this.snapshot.modelLoadState !== "loading") return;
    if (update.kind === "modelProgress") {
      this.publish({ modelProgress: update.progress });
      return;
    }
    const { status } = this.snapshot;
    this.publish({ modelLoadState: update.state, modelProgress: undefined });
    // A queued edit already uses the ready model. Replace a running or displayed prediction now.
    if (update.state === "loaded" && this.timer === undefined &&
        (status === "pending" || status === "scored" || status === "predictionFailed")) {
      this.schedule(false, true);
    }
  };

  private predict(drawing: GameDrawing, nuclei: readonly Nucleus[], signal: AbortSignal, legacyPipeline = false) {
    return this.getWorker().predict({
      structure: drawing.structure, nuclei, atomIds: drawing.atomIds, ...(legacyPipeline ? { legacyPipeline } : {})
    }, signal);
  }

  private async readIdentity(drawing: GameDrawing, signal: AbortSignal) {
    try {
      return await this.inspect(drawing.structure, signal);
    } catch {
      signal.throwIfAborted();
      return undefined;
    }
  }

  private async scoreDrawing(document: ChemDraftDocument, puzzle: Puzzle, signal: AbortSignal, edit: number | undefined): Promise<void> {
    try {
      markGamePrediction(edit, "run");
      const source = this.readDrawing(document);
      const lossy = lossyReport(source);
      const drawing = drawingToScore(source, lossy);
      if (!drawing) {
        const status = (source as ReaderResult).status as GameStatus;
        this.publish({ status: !lossy && NOT_READY.includes(status) ? status : "unsupported" });
        this.setError("drawing", lossy?.reason ?? readerMessage(source));
        return;
      }
      const nuclei = puzzle.spectra.map(spectrum => spectrum.nucleus);
      const workerResult = await this.predict(drawing, nuclei, signal, scoredWithLegacyPipeline(puzzle));
      signal.throwIfAborted();
      markGamePrediction(edit, "result");
      const prediction = predictionSnapshot(drawing, workerResult, nuclei);
      const isCode = puzzle.kind === "code";
      const spectra = isCode ? prediction.spectra.map(roundSpectrum) : prediction.spectra;
      const score = scoreSpectra(spectra, puzzle.spectra, isCode ? CODE_TOLERANCES : MEASURED_TOLERANCES);
      let solved = false;
      // A lossy drawing is scored as drawn but never checked against the answer.
      if (isCode && puzzle.salt && puzzle.hashes && !lossy) {
        const { hashes } = puzzle;
        const current = hashes.predictionInput !== undefined;
        const inspected = !current && hashes.smiles ? await this.readIdentity(drawing, signal) : undefined;
        solved = await matchesHashes(puzzle.salt, hashes, current
          ? { predictionInputIdCode: inputIdentity(drawing) }
          : {
              canonicalIsomericSmiles: inspected?.canonicalIsomericSmiles,
              oclIdCode: hashes.ocl ? legacyIdentity(drawing) : undefined,
              loneStereocentreStereoFreeIdCode: hashes.racemic ? loneStereocentreIdentity(drawing) : undefined
            });
      }
      signal.throwIfAborted();
      let changed = false;
      if (this.movePending) {
        this.progress.moves++;
        this.movePending = false;
        changed = true;
      }
      // The first solve is recorded on the first hash match, even when a model refresh finds it
      // without counting a move (an identity check that failed earlier can succeed on the rescore).
      if (solved && this.progress.solvedInMoves === null && this.progress.moves > 0) {
        this.progress.solvedInMoves = this.progress.moves;
        changed = true;
      }
      if (changed) this.saveProgress();
      if (this.pendingEdit === edit) this.pendingEdit = undefined;
      trackGamePrediction(prediction, edit);
      markGamePrediction(edit, "publish");
      const target = isCode && puzzle.predictor ? restrictPredictorId(puzzle.predictor, nuclei) : undefined;
      this.publish({
        status: "scored", prediction, solved, moves: this.progress.moves, solvedInMoves: this.progress.solvedInMoves,
        // A model refresh skips the pending reset, so a successful score replaces any earlier failure.
        errors: { ...this.snapshot.errors, drawing: lossy?.reason },
        predictorNote: target !== undefined && target !== prediction.predictorId
          ? { target, live: prediction.predictorId } : undefined,
        score: {
          ...score,
          unmatchedTargetPeaks: score.targetPeaks - score.matchedPeaks,
          unmatchedPredictedPeaks: prediction.spectra.reduce((total, spectrum) => total + spectrum.peaks.length, 0) - score.matchedPeaks
        }
      });
    } catch (error) {
      if (!signal.aborted) {
        this.publish({ status: "predictionFailed" });
        this.setError("drawing", `The drawing could not be scored. ${errorMessage(error)}`);
      }
    }
  }
}

type GamePredictionWarnings = NonNullable<GameSnapshot["prediction"]>["warnings"];
