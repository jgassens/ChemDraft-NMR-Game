/**
 * The game's command handlers. Each is a plain function of a PluginCommandContext plus injected
 * services, so tests can drive them with a mocked context and a mocked predictor.
 */
import type { PluginAskRequest, PluginAskResult, PluginCommandContext, PluginCommandResult } from "@chemdraft/plugin-api";

import type { Puzzle } from "../domain/puzzle";
import { decodePuzzleCode, looksLikePuzzleCode, PuzzleCodeError, roundSpectrum } from "../puzzles/code";
import { predictionToSpectra } from "../puzzles/fromPrediction";
import { matchesHashes } from "../puzzles/identity";
import { parsePeakList, PeakListError } from "../puzzles/peakList";
import { starterLabel } from "../puzzles/starter";
import { ASK_LOOKUP_ID, ASK_MODEL_ID, composeBoard, introQuestion, predictorQuestion, type BoardInput } from "../report/board";
import { nmrGameBoardPanelId } from "../manifest";
import { CODE_TOLERANCES, MEASURED_TOLERANCES, scoreSpectra, type SpectraScore } from "../scoring";
import { createMakePuzzle } from "./makePuzzle";
import {
  isAbortError,
  MODEL_DOWNLOAD_MB,
  PREDICTION_OPTIONS,
  type ModelActivity,
  type NmrPredictionResult,
  type NmrPredictor,
  type PredictorChoice
} from "./predictor";
import { hostCanonicalSmiles, safeOclIdCode, structureSourceOf } from "./structure";
import {
  GameStateStore,
  readIntroSeen,
  readPredictorChoice,
  writeIntroSeen,
  writePredictorChoice,
  type GameState,
  type MemoryChoiceHolder,
  type MemoryStateHolder
} from "./state";

export interface GameServices {
  /**
   * The predictor for the student's choice (production: the shared GNN predictor for "model", the
   * shared lookup-tables predictor for "lookup"). Before the student chooses, the game asks for "lookup".
   */
  getPredictor(choice: PredictorChoice): Promise<NmrPredictor>;
  /** Starter puzzle codes, in order. */
  starterCodes: readonly string[];
  /** Salt source for makePuzzle (tests pass a fixed one). */
  randomSalt?: () => string;
  /**
   * Whether the model is being fetched or imported, or is already loaded (production: modelActivity()).
   * Model fetches cannot be aborted, so switching to the lookup tables words its notice by this.
   * Without it the game does not know, and says nothing about model files.
   */
  modelActivity?: () => ModelActivity;
}

export interface PlayData {
  status: BoardInput["status"];
  score?: SpectraScore;
  solved?: boolean;
  moves: number;
}

export interface GameCommands {
  /**
   * The explicit play (menu, opening the panel): shows the board, then asks the one-time how-to-play
   * guide and, while no predictor is chosen, the predictor question, each in a host question box.
   */
  play(context: PluginCommandContext): Promise<PluginCommandResult<PlayData>>;
  /** The board's live re-run after an edit (and "Run again"): the board only, never a question. */
  refresh(context: PluginCommandContext): Promise<PluginCommandResult<PlayData>>;
  loadPuzzle(context: PluginCommandContext): Promise<PluginCommandResult<PlayData>>;
  nextPuzzle(context: PluginCommandContext): Promise<PluginCommandResult<PlayData>>;
  giveUp(context: PluginCommandContext): Promise<PluginCommandResult<PlayData>>;
  showIntro(context: PluginCommandContext): Promise<PluginCommandResult<PlayData>>;
  dismissIntro(context: PluginCommandContext): Promise<PluginCommandResult<PlayData>>;
  useModel(context: PluginCommandContext): Promise<PluginCommandResult<PlayData>>;
  useLookup(context: PluginCommandContext): Promise<PluginCommandResult<PlayData>>;
  makePuzzle(context: PluginCommandContext): Promise<PluginCommandResult<{ code: string }>>;
}

const CANCELLED = { ok: false as const, error: { code: "GAME_PLAY_SUPERSEDED", message: "A newer play replaced this one." } };

/**
 * The notice after "Use lookup tables". A model download already under way cannot be aborted, so it is
 * never called "not loaded": the game says it may finish and is ignored.
 */
export function lookupNotice(activity: ModelActivity | undefined): string {
  switch (activity) {
    case "idle":
      return "Prediction: lookup tables. No model file is loaded.";
    case "loading":
      return (
        "Prediction: lookup tables. A model download that had already started may finish in the background; " +
        "the game ignores it and uses the lookup tables."
      );
    case "loaded":
      return "Prediction: lookup tables. The model files already downloaded are not used.";
    default:
      return "Prediction: lookup tables. The model is not used.";
  }
}

/** Whether the host offers question boxes (PluginDialogsAPI.ask, API 0.1.29) to this command. */
export function canAsk(context: PluginCommandContext): boolean {
  return typeof context.dialogs?.ask === "function";
}

export function createGameCommands(services: GameServices): GameCommands {
  const memory: MemoryStateHolder = {};
  const choiceMemory: MemoryChoiceHolder = {};
  const choiceFor = (context: PluginCommandContext) => readPredictorChoice(context.storage, choiceMemory);
  // Set once a question is rejected: the host has no question UI, so later plays use the panel cards.
  let questionsUnavailable = false;
  const askable = (context: PluginCommandContext) => canAsk(context) && !questionsUnavailable;
  let current: AbortController | undefined;

  /**
   * Start a new generation of the board: play and makePuzzle share it, so a newer command aborts any
   * older one's prediction and the older one never shows its board.
   */
  function begin(): AbortSignal {
    current?.abort();
    const controller = new AbortController();
    current = controller;
    return controller.signal;
  }

  const storeFor = (context: PluginCommandContext) => new GameStateStore(context.storage, memory);

  async function starterPuzzle(index: number): Promise<Puzzle> {
    const count = services.starterCodes.length;
    const puzzle = await decodePuzzleCode(services.starterCodes[index]);
    return { ...puzzle, label: starterLabel(index, count) };
  }

  async function ensurePuzzle(store: GameStateStore): Promise<GameState> {
    const state = await store.load();
    if (state.puzzle) return state;
    if (services.starterCodes.length === 0) {
      throw new Error("No puzzle is loaded and the starter set is empty.");
    }
    return store.startPuzzle(await starterPuzzle(0), 0);
  }

  async function play(context: PluginCommandContext, notice?: string, countMove = true): Promise<PluginCommandResult<PlayData>> {
    // A newer play (or makePuzzle) supersedes any still running: abort its prediction and drop its result.
    const signal = begin();

    const store = storeFor(context);
    let state = await ensurePuzzle(store);
    // With question boxes the guide and the predictor question are asked there, never shown as cards.
    const questionsInDialogs = askable(context);
    const showIntro = !questionsInDialogs && !(await readIntroSeen(context.storage));
    const predictorChoice = await choiceFor(context);
    const puzzle = state.puzzle!;
    const show = async (
      input: Omit<
        BoardInput,
        "puzzle" | "moves" | "hintShown" | "solvedInMoves" | "notice" | "showIntro" | "predictorChoice" | "questionsInDialogs"
      >
    ) => {
      if (signal.aborted) return false;
      await context.panels?.showReport(
        nmrGameBoardPanelId,
        composeBoard({
          puzzle,
          moves: state.moves,
          solvedInMoves: state.solvedInMoves,
          hintShown: state.hintShown,
          notice,
          showIntro,
          predictorChoice,
          questionsInDialogs,
          ...input
        })
      );
      return true;
    };

    const molecules = await context.documents.getMolecules();
    if (signal.aborted) return CANCELLED;
    if (molecules.length === 0) {
      await show({ status: "noMolecule" });
      return { ok: true, data: { status: "noMolecule", moves: state.moves } };
    }
    if (molecules.length > 1) {
      await show({ status: "multipleMolecules" });
      return { ok: true, data: { status: "multipleMolecules", moves: state.moves } };
    }

    const molecule = molecules[0];
    const source = structureSourceOf(molecule);
    const sourceRef = { objectId: molecule.objectId, sourceFingerprint: molecule.sourceFingerprint };
    if (!source) {
      await show({ status: "unsupported", message: "This drawing has no structure the predictor can read.", source: sourceRef });
      return { ok: true, data: { status: "unsupported", moves: state.moves } };
    }

    const nuclei = puzzle.spectra.map((spectrum) => spectrum.nucleus);
    let prediction: NmrPredictionResult;
    try {
      const predictor = await services.getPredictor(predictorChoice ?? "lookup");
      if (signal.aborted) return CANCELLED;
      prediction = await predictor.predict(
        { structure: source, nuclei, options: PREDICTION_OPTIONS, sourceFingerprint: molecule.sourceFingerprint },
        signal
      );
    } catch (error) {
      if (signal.aborted || isAbortError(error)) return CANCELLED;
      const message = `The spectrum of this drawing could not be predicted: ${error instanceof Error ? error.message : String(error)}`;
      await show({ status: "predictionFailed", message, source: sourceRef });
      return { ok: true, data: { status: "predictionFailed", moves: state.moves } };
    }
    if (signal.aborted) return CANCELLED;

    const tolerances = puzzle.kind === "code" ? CODE_TOLERANCES : MEASURED_TOLERANCES;
    // A code stores its peaks rounded (0.01 ppm ¹H, 0.1 ppm ¹³C); compare at that same precision so the
    // answer scores exactly 100.
    const predicted = predictionToSpectra(prediction, nuclei);
    const score = scoreSpectra(puzzle.kind === "code" ? predicted.map(roundSpectrum) : predicted, puzzle.spectra, tolerances);

    let solved = false;
    if (puzzle.kind === "code" && puzzle.salt && puzzle.hashes) {
      const identity = {
        canonicalIsomericSmiles: puzzle.hashes.smiles ? await hostCanonicalSmiles(context, source) : undefined,
        oclIdCode: puzzle.hashes.ocl ? safeOclIdCode(source) : undefined
      };
      solved = await matchesHashes(puzzle.salt, puzzle.hashes, identity);
      if (signal.aborted) return CANCELLED;
    }

    // Re-read and update the counters only now, so a superseded play never counts.
    const latest = await store.load();
    state = {
      ...latest,
      moves: countMove ? latest.moves + 1 : latest.moves,
      ...(countMove && solved && latest.solvedInMoves === undefined ? { solvedInMoves: latest.moves + 1 } : {})
    };
    if (signal.aborted) return CANCELLED;
    await store.save(state);

    const shown = await show({ status: "scored", prediction, score, solved, source: sourceRef });
    if (!shown) return CANCELLED;
    return { ok: true, data: { status: "scored", score, solved, moves: state.moves } };
  }

  async function loadPuzzle(context: PluginCommandContext): Promise<PluginCommandResult<PlayData>> {
    const text = context.input?.text?.trim() ?? "";
    if (text.length === 0) {
      return play(context, "Paste a puzzle code or a measured peak list into the box below, then press Load.");
    }
    let puzzle: Puzzle;
    try {
      puzzle = looksLikePuzzleCode(text) ? await decodePuzzleCode(text) : parsePeakList(text);
    } catch (error) {
      if (error instanceof PuzzleCodeError || error instanceof PeakListError) {
        const message = error instanceof PeakListError ? `The peak list was not loaded:\n${error.problems.join("\n")}` : error.message;
        await play(context, message);
        return { ok: false, error: { code: error instanceof PeakListError ? "GAME_BAD_PEAK_LIST" : "GAME_BAD_PUZZLE_CODE", message } };
      }
      throw error;
    }
    await storeFor(context).startPuzzle(puzzle);
    return play(
      context,
      puzzle.kind === "code" ? "Puzzle code loaded." : `Measured ${puzzle.spectra[0].nucleus} peak list loaded.`
    );
  }

  async function nextPuzzle(context: PluginCommandContext): Promise<PluginCommandResult<PlayData>> {
    const count = services.starterCodes.length;
    if (count === 0) return { ok: false, error: { code: "GAME_NO_STARTERS", message: "The starter set is empty." } };
    const store = storeFor(context);
    const state = await store.load();
    const index = (state.starterIndex + 1) % count;
    const puzzle = await starterPuzzle(index);
    await store.startPuzzle(puzzle, index);
    return play(context, `${puzzle.label} loaded.`);
  }

  async function giveUp(context: PluginCommandContext): Promise<PluginCommandResult<PlayData>> {
    const store = storeFor(context);
    const state = await ensurePuzzle(store);
    await store.save({ ...state, hintShown: true });
    return play(context);
  }

  /** Ask one question; undefined when the host refused it (e.g. another question is still open). */
  async function ask(context: PluginCommandContext, request: PluginAskRequest): Promise<PluginAskResult | undefined> {
    try {
      return await context.dialogs!.ask!(request);
    } catch {
      questionsUnavailable = true;
      return undefined;
    }
  }

  /** The guide as a question box. Either answer (Got it, or closing it) marks it seen. */
  async function askIntro(context: PluginCommandContext): Promise<void> {
    const answer = await ask(context, introQuestion());
    if (answer) await writeIntroSeen(context.storage, true);
  }

  /**
   * After an explicit play has shown the board (so it never waits on an answer): the one-time guide, then
   * the predictor question while none is chosen. Closing the predictor question stores nothing; the
   * lookup tables keep predicting and the next explicit play asks again. Answers are not moves.
   */
  async function askAfterPlay(
    context: PluginCommandContext,
    shown: PluginCommandResult<PlayData>
  ): Promise<PluginCommandResult<PlayData>> {
    if (!askable(context)) return shown;
    if (!(await readIntroSeen(context.storage))) await askIntro(context);
    if (questionsUnavailable) return play(context, undefined, false);
    if ((await choiceFor(context)) !== undefined) return shown;
    const answer = await ask(context, predictorQuestion());
    if (questionsUnavailable) return play(context, undefined, false);
    if (answer?.status !== "chosen") return shown;
    if (answer.buttonId === ASK_MODEL_ID) return useModel(context);
    if (answer.buttonId === ASK_LOOKUP_ID) return useLookup(context);
    return shown;
  }

  async function showIntro(context: PluginCommandContext): Promise<PluginCommandResult<PlayData>> {
    if (askable(context)) {
      // Board first (not a move), then the guide; the board has no card to change afterwards.
      const shown = await play(context, undefined, false);
      await askIntro(context);
      if (!questionsUnavailable) return shown;
    }
    await writeIntroSeen(context.storage, false);
    return play(context, undefined, false);
  }

  async function dismissIntro(context: PluginCommandContext): Promise<PluginCommandResult<PlayData>> {
    await writeIntroSeen(context.storage, true);
    return play(context, undefined, false);
  }

  // Choosing (or switching) the predictor is not a move, like the help buttons.
  async function useModel(context: PluginCommandContext): Promise<PluginCommandResult<PlayData>> {
    await writePredictorChoice(context.storage, choiceMemory, "model");
    return play(
      context,
      `Prediction: model. The ${MODEL_DOWNLOAD_MB} MB of model files load with the next prediction; the HOSE lookup stays as fallback.`,
      false
    );
  }

  async function useLookup(context: PluginCommandContext): Promise<PluginCommandResult<PlayData>> {
    await writePredictorChoice(context.storage, choiceMemory, "lookup");
    return play(context, lookupNotice(services.modelActivity?.()), false);
  }

  const makePuzzle = createMakePuzzle(services, choiceFor, begin);

  return {
    play: async (context) => askAfterPlay(context, await play(context)),
    refresh: (context) => play(context),
    loadPuzzle,
    nextPuzzle,
    giveUp,
    showIntro,
    dismissIntro,
    useModel,
    useLookup,
    makePuzzle
  };
}
