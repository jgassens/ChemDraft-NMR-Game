/** The game board: a declarative panel report (the host renders it). */
import type { PluginPanelReport, PluginPanelSection } from "@chemdraft/plugin-api";
import type { NmrPredictionResult } from "@chemdraft/plugin-nmr-predictor/src/domain/contracts";

import {
  GNN_PREDICTOR_ID,
  HOSE_PREDICTOR_ID,
  isModelUnavailable,
  LEGACY_PREDICTOR_ID,
  MODEL_DOWNLOAD_MB,
  predictorIdOf,
  type PredictorChoice
} from "../application/predictor";
import type { Puzzle } from "../domain/puzzle";
import { nucleusLabel } from "../domain/spectrum";
import {
  nmrGameDismissIntroCommandId,
  nmrGameGiveUpCommandId,
  nmrGameLoadPuzzleCommandId,
  nmrGameMakePuzzleCommandId,
  nmrGameNextPuzzleCommandId,
  nmrGamePlayCommandId,
  nmrGameShowIntroCommandId,
  nmrGameUseLookupCommandId,
  nmrGameUseModelCommandId
} from "../manifest";
import { MAX_SCORED_PEAKS, type SpectraScore } from "../scoring";
import { predictedFigure, predictionShifts, sharedDomain, spectrumShifts, targetFigure } from "./figures";

export const BOARD_TITLE = "Spectrum Match";

export type BoardStatus = "noMolecule" | "multipleMolecules" | "unsupported" | "predictionFailed" | "scored";

export interface BoardInput {
  puzzle: Puzzle;
  status: BoardStatus;
  /** Short message shown first (e.g. "Puzzle loaded", or a load error). */
  notice?: string;
  /** Explanation for unsupported / predictionFailed. */
  message?: string;
  prediction?: NmrPredictionResult;
  score?: SpectraScore;
  solved?: boolean;
  moves: number;
  solvedInMoves?: number;
  hintShown: boolean;
  /** Show the one-time "How to play" card (and drop the separate element hint, which it contains). */
  showIntro?: boolean;
  /** The student's predictor choice; undefined until they choose (the board then asks, and uses the lookup). */
  predictorChoice?: PredictorChoice;
  source?: { objectId: string; sourceFingerprint: string };
}

export const SCORE_EXPLANATION_CODE =
  "The score is a game score: how closely the predicted spectrum of your molecule matches the target " +
  "peak list (shift, multiplicity and proton count of each peak, paired one-to-one). It is not a confidence " +
  "or a probability that your structure is right. The score always uses the primary shifts (the GNN's, " +
  "or the lookup's when the lookup tables predict), whichever view you pick in a spectrum's comparison menu.";

export const SCORE_EXPLANATION_MEASURED =
  "The score is a game score: closeness to a measured spectrum, comparing the predicted spectrum of your " +
  "molecule with the measured peak list. The predictor is approximate, so even the right molecule rarely " +
  "scores 100, and the score is not a confidence or a probability that your structure is right. " +
  "The score always uses the primary shifts (the GNN's, or the lookup's when the lookup tables predict), " +
  "whichever view you pick in a spectrum's comparison menu.";

export const ELEMENT_HINT =
  "To change an atom's element, hover over it and type its symbol (O, N, S, Cl, Br...).";

export const INTRO_LINES = [
  "1. Goal: draw a molecule whose predicted spectrum matches the target.",
  "2. Drawing: pick the bond tool, click the canvas, click an atom to grow from it, click a bond to make it double or triple. Rings and chains are on the toolbar.",
  "3. Elements: hover an atom and type its symbol (O, N, S, Cl, Br...).",
  "4. Spectra: the target is on top, your molecule's predicted spectrum below, updating as you draw. You choose the predictor: a graph neural network trained on NMRShiftDB2 shifts (a one-time model download, HOSE lookup as fallback; a spectrum's menu compares the GNN with the lookup), or the smaller but weaker HOSE lookup tables. ≈ marks a rough estimate (no database match).",
  "5. Score: 0-100 for how close you are; puzzle codes also show 'Solved' when you find the answer.",
  "6. Buttons: Next puzzle, Give up, Make puzzle from selection, and Prediction to switch between the model and the lookup tables.",
  "7. Paste a puzzle code or a measured peak list in the box at the bottom."
];

function statusText(input: BoardInput): string {
  const { puzzle } = input;
  const lead = puzzle.label && !input.notice?.startsWith(puzzle.label) ? `${puzzle.label}. ` : "";
  const goal =
    puzzle.kind === "code"
      ? "Draw a molecule whose predicted spectrum matches the target."
      : "Draw a molecule whose predicted spectrum comes as close as possible to this measured spectrum.";
  const nuclei = puzzle.spectra.map((spectrum) => nucleusLabel(spectrum.nucleus)).join(" and ");
  let state = "";
  switch (input.status) {
    case "noMolecule":
      state = "Start drawing: the predicted spectrum appears here as you place bonds.";
      break;
    case "multipleMolecules":
      state = "Keep one molecule on the page: the game predicts the spectrum of a single molecule.";
      break;
    case "unsupported":
    case "predictionFailed":
      state = input.message ?? "The spectrum of this drawing could not be predicted.";
      break;
    case "scored":
      state = `Predicted ${nuclei} spectrum updated.`;
      break;
  }
  return `${lead}${goal} ${state}`.trim();
}

/** The owner's question, with the measured download size. */
export const PREDICTOR_QUESTION =
  `Download ${MODEL_DOWNLOAD_MB} MB of model weight files for better NMR prediction, or use weaker, but smaller, lookup tables?`;

export const DOWNLOAD_MODEL_LABEL = `Download model (${MODEL_DOWNLOAD_MB} MB)`;
export const USE_LOOKUP_LABEL = "Use lookup tables";

/** The choice card shown until the student picks a predictor. */
export function predictorChoiceCard(): PluginPanelSection[] {
  return [
    {
      kind: "text",
      title: "Choose the predictor",
      body: `${PREDICTOR_QUESTION}\nUntil you choose, spectra come from the lookup tables. You can switch later.`
    },
    {
      kind: "actions",
      id: "predictor-choice",
      buttons: [
        { id: "choose-model", label: DOWNLOAD_MODEL_LABEL, commandId: nmrGameUseModelCommandId, disabled: false, tone: "primary" },
        { id: "choose-lookup", label: USE_LOOKUP_LABEL, commandId: nmrGameUseLookupCommandId, disabled: false, tone: "default" }
      ]
    }
  ];
}

/** The "Prediction" row of the Game table. */
export function predictionLabel(choice: PredictorChoice | undefined): string {
  if (choice === "model") return `Model (${GNN_PREDICTOR_ID})`;
  if (choice === "lookup") return `Lookup tables (${HOSE_PREDICTOR_ID})`;
  return `Lookup tables (${HOSE_PREDICTOR_ID}) until you choose`;
}

export const MODEL_UNAVAILABLE_NOTICE =
  "The neural-network model could not load in this browser; shifts come from the HOSE lookup.";

/** The predictor id of a code target; stored code puzzles from before SM4 have none and are hose-0.2.0. */
export function targetPredictor(puzzle: Puzzle): string | undefined {
  return puzzle.kind === "code" ? (puzzle.predictor ?? LEGACY_PREDICTOR_ID) : undefined;
}

/**
 * One line when a code target was made by a different predictor than the one scoring the drawing: even
 * the right molecule may then score below 100. Solved (by structure hash) is unaffected.
 */
export function predictorMismatchText(targetId: string | undefined, currentId: string): string | undefined {
  if (targetId === undefined || targetId === currentId) return undefined;
  const older = targetId === LEGACY_PREDICTOR_ID || (targetId.startsWith("hose-") && currentId === GNN_PREDICTOR_ID);
  return (
    `This puzzle was made with ${older ? "an older" : "a different"} predictor (${targetId}; now ${currentId}), so even ` +
    "the right molecule may score below 100; Solved still recognises the answer."
  );
}

function warningsText(prediction: NmrPredictionResult): PluginPanelSection | undefined {
  if (prediction.warnings.length === 0) return undefined;
  const lines = prediction.warnings.slice(0, 20).map((warning) => `• ${warning.message}`);
  if (prediction.warnings.length > 20) lines.push(`• …and ${prediction.warnings.length - 20} more.`);
  return { kind: "text", title: "Predictor notes", body: lines.join("\n") };
}

export function hintText(puzzle: Puzzle): string {
  if (puzzle.kind === "measured") {
    return (
      "This target is a measured peak list, so the game holds no answer to reveal. Compare peak by peak: " +
      "shifts point to functional groups, multiplicities count neighbouring protons (n + 1 rule) and nH " +
      "counts the protons in each environment. Ask your teacher for the compound."
    );
  }
  const formula = puzzle.formula
    ? `Formula hint: ${puzzle.formula}.`
    : "This code carries no formula hint.";
  return (
    "The answer is hidden in the puzzle code by design: the code holds only the target peaks and a salted " +
    `one-way hash of the answer, never its structure, so the game cannot show it. ${formula} Ask your teacher ` +
    "for the answer."
  );
}

export function composeBoard(input: BoardInput): PluginPanelReport {
  const { puzzle } = input;
  const sections: PluginPanelSection[] = [];

  sections.push({ kind: "text", body: input.notice ? `${input.notice}\n\n${statusText(input)}` : statusText(input) });

  if (input.prediction && isModelUnavailable(input.prediction)) {
    sections.push({ kind: "text", body: MODEL_UNAVAILABLE_NOTICE });
  }
  // Before the first prediction, compare with the predictor the student's choice runs.
  const current = input.prediction
    ? predictorIdOf(input.prediction)
    : input.predictorChoice === "model"
      ? GNN_PREDICTOR_ID
      : HOSE_PREDICTOR_ID;
  const mismatch = predictorMismatchText(targetPredictor(puzzle), current);
  if (mismatch) sections.push({ kind: "text", body: mismatch });

  if (input.showIntro) {
    sections.push({ kind: "text", title: "How to play", body: INTRO_LINES.join("\n") });
    sections.push({
      kind: "actions",
      id: "intro-actions",
      buttons: [{ id: "intro-dismiss", label: "Got it", commandId: nmrGameDismissIntroCommandId, disabled: false, tone: "primary" }]
    });
  } else if (!(puzzle.kind === "code" && input.solved === true)) {
    sections.push({ kind: "text", body: ELEMENT_HINT });
  }

  if (input.predictorChoice === undefined) sections.push(...predictorChoiceCard());

  const scored = input.status === "scored" && input.prediction !== undefined;
  for (const spectrum of puzzle.spectra) {
    // One domain for both figures, alternatives included so "Show both" cannot push a peak off-canvas.
    const shifts = spectrumShifts(spectrum);
    if (scored) shifts.push(...predictionShifts(input.prediction!, spectrum.nucleus));
    const domain = sharedDomain(spectrum.nucleus, shifts);
    sections.push(targetFigure(spectrum, puzzle.kind, domain, targetPredictor(puzzle)));
    if (scored) sections.push(predictedFigure(input.prediction!, spectrum.nucleus, domain));
  }

  if (scored) {
    const warnings = warningsText(input.prediction!);
    if (warnings) sections.push(warnings);
  }

  const solved = puzzle.kind === "code" && input.solved === true;
  if (solved) {
    const moves = input.solvedInMoves ?? input.moves;
    sections.push({
      kind: "text",
      title: "Solved",
      body: `Solved! The molecule on the page is the puzzle's answer. You found it in ${moves} move${moves === 1 ? "" : "s"}.`
    });
  }

  const rows: { label: string; value: string }[] = [];
  if (scored && input.score) {
    rows.push({ label: "Score (0–100)", value: String(input.score.score) });
    rows.push({ label: "Peaks matched", value: `${input.score.matchedPeaks} of ${input.score.targetPeaks}` });
    if (input.score.nuclei.length > 1) {
      for (const nucleus of input.score.nuclei) {
        rows.push({ label: `${nucleusLabel(nucleus.nucleus)} score`, value: String(nucleus.score) });
      }
    }
  } else {
    rows.push({ label: "Score (0–100)", value: "—" });
  }
  rows.push({ label: "Moves", value: String(input.moves) });
  rows.push({ label: "Target type", value: puzzle.kind === "code" ? "Puzzle code" : "Measured spectrum" });
  rows.push({ label: "Prediction", value: predictionLabel(input.predictorChoice) });
  if (solved) {
    const moves = input.solvedInMoves ?? input.moves;
    rows.push({ label: "Solved", value: `Yes, in ${moves} move${moves === 1 ? "" : "s"}` });
  }
  sections.push({ kind: "keyValue", title: "Game", rows });

  if (scored && input.score) {
    const tooMany = input.score.nuclei.filter((nucleus) => nucleus.tooManyPeaks);
    if (tooMany.length > 0) {
      const names = tooMany.map((nucleus) => nucleusLabel(nucleus.nucleus)).join(" and ");
      sections.push({
        kind: "text",
        title: "Too many peaks to score",
        body:
          `The ${names} spectrum has more than ${MAX_SCORED_PEAKS} peaks, so its peaks were not matched and ` +
          "it scores 0. Draw a smaller molecule (or only the one you mean to play) to get a score."
      });
    }
  }

  if (input.hintShown) sections.push({ kind: "text", title: "Given up", body: hintText(puzzle) });

  sections.push({
    kind: "text",
    title: "About the score",
    body: puzzle.kind === "code" ? SCORE_EXPLANATION_CODE : SCORE_EXPLANATION_MEASURED
  });

  sections.push({
    kind: "actions",
    id: "game-actions",
    buttons: [
      { id: "next-puzzle", label: "Next puzzle", commandId: nmrGameNextPuzzleCommandId, disabled: false, tone: "primary" },
      { id: "give-up", label: "Give up", commandId: nmrGameGiveUpCommandId, disabled: false, tone: "default" },
      {
        id: "make-puzzle",
        label: "Make puzzle from selection",
        commandId: nmrGameMakePuzzleCommandId,
        disabled: false,
        tone: "default"
      },
      { id: "how-to-play", label: "How to play", commandId: nmrGameShowIntroCommandId, disabled: false, tone: "default" },
      ...(input.predictorChoice === undefined ? [] : [switchPredictorButton(input.predictorChoice)])
    ]
  });

  sections.push(loadPrompt());

  sections.push({
    kind: "text",
    title: "Data",
    body:
      "Predicted spectra come from the ChemDraft NMR predictor v0.4.0, as you choose: a graph neural network " +
      "trained on NMRShiftDB2 shifts (the database does not mark which are experimental), with a HOSE lookup in " +
      "NMRShiftDB2-derived statistics as fallback, or that HOSE lookup alone. Model weights and statistics derive from nmrshiftdb2 " +
      "(© nmrshiftdb2 contributors, nmrshiftdb2 Database License, ODbL-derived)."
  });

  return {
    title: BOARD_TITLE,
    sections,
    ...(input.source ? { source: input.source } : {}),
    rerunCommandId: nmrGamePlayCommandId,
    liveRerun: true
  };
}

/** "Prediction: model / lookup tables": shows the current predictor and switches to the other. Never automatic. */
export function switchPredictorButton(choice: PredictorChoice) {
  return choice === "model"
    ? {
        id: "switch-predictor",
        label: "Prediction: model (switch to lookup tables)",
        commandId: nmrGameUseLookupCommandId,
        disabled: false,
        tone: "default" as const
      }
    : {
        id: "switch-predictor",
        label: `Prediction: lookup tables (switch to model, ${MODEL_DOWNLOAD_MB} MB)`,
        commandId: nmrGameUseModelCommandId,
        disabled: false,
        tone: "default" as const
      };
}

export function loadPrompt(): PluginPanelSection {
  return {
    kind: "prompt",
    id: "load-puzzle",
    title: "New target",
    commandId: nmrGameLoadPuzzleCommandId,
    label: "Puzzle code or measured peak list",
    placeholder: "SM4.… or one peak per line, e.g.\n1.25, t, 3, 7.1\n3.69, q, 2, 7.1",
    submitLabel: "Load",
    maxLength: 20000,
    rows: 4,
    disabled: false,
    hint: "Peak list: 'ppm, multiplicity, nH' then optional J in Hz; '#' starts a comment; a first line '13C' switches to a 13C list ('ppm' or 'ppm, nC')."
  };
}
