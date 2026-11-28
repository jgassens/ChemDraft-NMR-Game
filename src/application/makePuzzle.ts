/**
 * makePuzzle (teacher): predict ¹H and ¹³C for one molecule and turn the spectra into a puzzle code.
 * The code holds peaks, an optional formula hint, a salt and salted hashes — never the structure.
 */
import type {
  PluginCommandContext,
  PluginCommandResult,
  PluginPanelReport,
  PluginPanelSection,
  PluginSelectedMolecule
} from "@chemdraft/plugin-api";

import type { Nucleus, Spectrum } from "../domain/spectrum";
import { nucleusLabel } from "../domain/spectrum";
import { encodePuzzleCode, PuzzleCodeError, roundSpectrum } from "../puzzles/code";
import { randomSalt } from "../puzzles/encoding";
import { predictionToSpectra } from "../puzzles/fromPrediction";
import { hashCanonicalSmiles, hashOclIdCode } from "../puzzles/identity";
import { sharedDomain, spectrumShifts, targetFigure } from "../report/figures";
import { nmrGameBoardPanelId, nmrGameMakePuzzleCommandId, nmrGamePlayCommandId } from "../manifest";
import type { GameServices } from "./game";
import { hostCanonicalSmiles, safeOclIdCode, structureSourceOf } from "./structure";
import { isAbortError, PREDICTION_OPTIONS, predictorIdOf, type PredictorChoice } from "./predictor";
import { modelFallbackNotice } from "../report/board";

const PUZZLE_NUCLEI: readonly Nucleus[] = ["1H", "13C"];

function failure(code: string, message: string) {
  return { ok: false as const, error: { code, message } };
}

/** The molecule to turn into a puzzle: exactly one selected molecule (needs selection.read). */
async function pickMolecule(
  context: PluginCommandContext
): Promise<{ ok: true; molecule: PluginSelectedMolecule } | { ok: false; message: string }> {
  if (!context.selection) {
    return { ok: false, message: "Make puzzle needs access to the selection; reinstall the plugin and allow selection.read." };
  }
  const molecules = (await context.selection.getSelection()).molecules;
  if (molecules.length === 1) return { ok: true, molecule: molecules[0] };
  return {
    ok: false,
    message:
      molecules.length === 0
        ? "Select the molecule to turn into a puzzle, then choose Make puzzle again."
        : `Select exactly one molecule (${molecules.length} are selected).`
  };
}

async function formulaHint(context: PluginCommandContext, molecule: PluginSelectedMolecule): Promise<string | undefined> {
  const properties = context.chemistry?.properties;
  if (!properties) return undefined;
  const format = molecule.structureFormat === "smiles" ? "smiles" : "molfile";
  if (molecule.structure.length === 0 || molecule.structure.length > 5000) return undefined;
  try {
    const result = await properties({ format, structure: molecule.structure });
    return result.available ? result.formula : undefined;
  } catch {
    return undefined;
  }
}

const SUPERSEDED = failure("GAME_PLAY_SUPERSEDED", "A newer command replaced this one.");

/**
 * `begin` starts a new generation of the board (the game shares one with play), aborting any older
 * command; a makePuzzle that is superseded predicts no further and never shows its report.
 */
export function createMakePuzzle(
  services: GameServices,
  choiceFor: (context: PluginCommandContext) => Promise<PredictorChoice | undefined> = async () => undefined,
  begin: () => AbortSignal = () => new AbortController().signal
) {
  return async function makePuzzle(context: PluginCommandContext): Promise<PluginCommandResult<{ code: string }>> {
    const signal = begin();
    const show = async (report: () => PluginPanelReport): Promise<boolean> => {
      if (signal.aborted) return false;
      await context.panels?.showReport(nmrGameBoardPanelId, report());
      return true;
    };
    const showMessage = (message: string) => show(() => messageReport(message));

    const picked = await pickMolecule(context);
    if (signal.aborted) return SUPERSEDED;
    if (!picked.ok) {
      await showMessage(picked.message);
      return failure("GAME_NEED_ONE_MOLECULE", picked.message);
    }
    const molecule = picked.molecule;
    const source = structureSourceOf(molecule);
    if (!source) {
      const message = "This molecule has no structure the predictor can read.";
      await showMessage(message);
      return failure("GAME_UNSUPPORTED_STRUCTURE", message);
    }

    let spectra: Spectrum[];
    let warnings: string[];
    let predictor: string;
    let fallbackNotice: string | undefined;
    try {
      // The student's predictor choice; before any choice, the lookup tables (never the model).
      const nmr = await services.getPredictor((await choiceFor(context)) ?? "lookup");
      if (signal.aborted) return SUPERSEDED;
      const result = await nmr.predict(
        {
          structure: source,
          nuclei: PUZZLE_NUCLEI,
          options: PREDICTION_OPTIONS,
          sourceFingerprint: molecule.sourceFingerprint
        },
        signal
      );
      if (signal.aborted) return SUPERSEDED;
      spectra = predictionToSpectra(result, PUZZLE_NUCLEI).filter((spectrum) => spectrum.peaks.length > 0);
      warnings = result.warnings.map((warning) => warning.message);
      // Per nucleus, from what actually produced the peaks the code stores.
      const nuclei = spectra.map((spectrum) => spectrum.nucleus);
      predictor = predictorIdOf(result, nuclei.length > 0 ? nuclei : PUZZLE_NUCLEI);
      fallbackNotice = modelFallbackNotice(result, nuclei.length > 0 ? nuclei : PUZZLE_NUCLEI);
    } catch (error) {
      if (signal.aborted || isAbortError(error)) return SUPERSEDED;
      const message = `The spectrum of this molecule could not be predicted: ${error instanceof Error ? error.message : String(error)}`;
      await showMessage(message);
      return failure("GAME_PREDICTION_FAILED", message);
    }
    if (spectra.length === 0) {
      const message = "The predictor found no ¹H or ¹³C peaks for this molecule, so it cannot become a puzzle.";
      await showMessage(message);
      return failure("GAME_NO_PEAKS", message);
    }

    const salt = (services.randomSalt ?? randomSalt)();
    const canonical = await hostCanonicalSmiles(context, source);
    const idCode = safeOclIdCode(source);
    const hashes = {
      ...(canonical !== undefined ? { smiles: await hashCanonicalSmiles(salt, canonical) } : {}),
      ...(idCode !== undefined ? { ocl: await hashOclIdCode(salt, idCode) } : {})
    };
    const formula = await formulaHint(context, molecule);
    if (signal.aborted) return SUPERSEDED;
    let code: string;
    try {
      code = await encodePuzzleCode({ spectra, formula, salt, hashes, predictor });
    } catch (error) {
      if (!(error instanceof PuzzleCodeError)) throw error;
      await showMessage(error.message);
      return failure("GAME_PUZZLE_TOO_LARGE", error.message);
    }

    const shown = await show(() => composeMadePuzzleReport(code, spectra, warnings, formula, hashes, predictor, fallbackNotice));
    if (!shown) return SUPERSEDED;
    return { ok: true, data: { code } };
  };
}

function messageReport(message: string): PluginPanelReport {
  return {
    title: "Spectrum Match: make a puzzle",
    sections: [
      { kind: "text", body: message },
      backToGame()
    ],
    rerunCommandId: nmrGameMakePuzzleCommandId
  };
}

function backToGame(): PluginPanelSection {
  return {
    kind: "actions",
    id: "made-actions",
    buttons: [{ id: "back-to-game", label: "Back to the game", commandId: nmrGamePlayCommandId, disabled: false, tone: "default" }]
  };
}

export function composeMadePuzzleReport(
  code: string,
  spectra: readonly Spectrum[],
  warnings: readonly string[],
  formula: string | undefined,
  hashes: { smiles?: string; ocl?: string },
  predictor: string,
  fallbackNotice?: string
): PluginPanelReport {
  const rounded = spectra.map(roundSpectrum);
  const sections: PluginPanelSection[] = [
    ...(fallbackNotice ? [{ kind: "text" as const, body: fallbackNotice }] : []),
    { kind: "text", title: "Puzzle code", body: code },
    {
      kind: "text",
      title: "How to use it",
      body:
        "Copy the whole code above and give it to your students. In Spectrum Match they paste it into the " +
        "\"New target\" box and press Load, then draw molecules until the predicted spectrum matches. The code " +
        "holds the predicted peaks below" +
        (formula ? ", the formula hint" : "") +
        " and a salted one-way hash of the answer — never the structure — so students cannot read the answer " +
        "out of it. Editing the code by hand makes it fail its checksum."
    }
  ];
  for (const spectrum of rounded) {
    sections.push(targetFigure(spectrum, "code", sharedDomain(spectrum.nucleus, spectrumShifts(spectrum)), predictor));
  }
  sections.push({
    kind: "keyValue",
    title: "Puzzle",
    rows: [
      ...rounded.map((spectrum) => ({ label: `${nucleusLabel(spectrum.nucleus)} peaks`, value: String(spectrum.peaks.length) })),
      { label: "Formula hint", value: formula ?? "not available on this host" },
      { label: "Predictor", value: predictor },
      {
        label: "Solved check",
        value: hashes.smiles || hashes.ocl ? "included (salted hash of the answer)" : "not available: students can score but not 'solve'"
      },
      { label: "Code length", value: `${code.length} characters` }
    ]
  });
  if (warnings.length > 0) {
    sections.push({
      kind: "text",
      title: "Predictor notes",
      body: warnings.slice(0, 20).map((warning) => `• ${warning}`).join("\n")
    });
  }
  sections.push(backToGame());
  return { title: "Spectrum Match: new puzzle", sections, rerunCommandId: nmrGameMakePuzzleCommandId };
}
