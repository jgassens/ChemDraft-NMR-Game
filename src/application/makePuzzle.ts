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
import { encodePuzzleCode, roundSpectrum } from "../puzzles/code";
import { randomSalt } from "../puzzles/encoding";
import { predictionToSpectra } from "../puzzles/fromPrediction";
import { hashCanonicalSmiles, hashOclIdCode } from "../puzzles/identity";
import { sharedDomain, targetFigure } from "../report/figures";
import { nmrGameBoardPanelId, nmrGameMakePuzzleCommandId, nmrGamePlayCommandId } from "../manifest";
import type { GameServices } from "./game";
import { hostCanonicalSmiles, safeOclIdCode, structureSourceOf } from "./structure";
import { PREDICTION_OPTIONS } from "./predictor";

const PUZZLE_NUCLEI: readonly Nucleus[] = ["1H", "13C"];

function failure(code: string, message: string) {
  return { ok: false as const, error: { code, message } };
}

/**
 * The molecule to turn into a puzzle: the selected one when the host exposes the selection to this
 * plugin, otherwise the only molecule on the page (the plugin does not request selection.read).
 */
async function pickMolecule(
  context: PluginCommandContext
): Promise<{ ok: true; molecule: PluginSelectedMolecule } | { ok: false; message: string }> {
  if (context.selection) {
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
  const molecules = await context.documents.getMolecules();
  if (molecules.length === 1) return { ok: true, molecule: molecules[0] };
  return {
    ok: false,
    message:
      molecules.length === 0
        ? "Draw the molecule to turn into a puzzle first."
        : `Make puzzle uses the one molecule on the page, but this page has ${molecules.length}. Keep only the answer molecule on the page.`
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

export function createMakePuzzle(services: GameServices) {
  return async function makePuzzle(context: PluginCommandContext): Promise<PluginCommandResult<{ code: string }>> {
    const picked = await pickMolecule(context);
    if (!picked.ok) {
      await showMessage(context, picked.message);
      return failure("GAME_NEED_ONE_MOLECULE", picked.message);
    }
    const molecule = picked.molecule;
    const source = structureSourceOf(molecule);
    if (!source) {
      const message = "This molecule has no structure the predictor can read.";
      await showMessage(context, message);
      return failure("GAME_UNSUPPORTED_STRUCTURE", message);
    }

    let spectra: Spectrum[];
    let warnings: string[];
    try {
      const predictor = await services.getPredictor();
      const result = await predictor.predict({
        structure: source,
        nuclei: PUZZLE_NUCLEI,
        options: PREDICTION_OPTIONS,
        sourceFingerprint: molecule.sourceFingerprint
      });
      spectra = predictionToSpectra(result, PUZZLE_NUCLEI).filter((spectrum) => spectrum.peaks.length > 0);
      warnings = result.warnings.map((warning) => warning.message);
    } catch (error) {
      const message = `The spectrum of this molecule could not be predicted: ${error instanceof Error ? error.message : String(error)}`;
      await showMessage(context, message);
      return failure("GAME_PREDICTION_FAILED", message);
    }
    if (spectra.length === 0) {
      const message = "The predictor found no ¹H or ¹³C peaks for this molecule, so it cannot become a puzzle.";
      await showMessage(context, message);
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
    const code = await encodePuzzleCode({ spectra, formula, salt, hashes });

    await context.panels?.showReport(nmrGameBoardPanelId, composeMadePuzzleReport(code, spectra, warnings, formula, hashes));
    return { ok: true, data: { code } };
  };
}

async function showMessage(context: PluginCommandContext, message: string): Promise<void> {
  await context.panels?.showReport(nmrGameBoardPanelId, {
    title: "Spectrum Match: make a puzzle",
    sections: [
      { kind: "text", body: message },
      backToGame()
    ],
    rerunCommandId: nmrGameMakePuzzleCommandId
  });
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
  hashes: { smiles?: string; ocl?: string }
): PluginPanelReport {
  const rounded = spectra.map(roundSpectrum);
  const sections: PluginPanelSection[] = [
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
    sections.push(targetFigure(spectrum, "code", sharedDomain(spectrum.nucleus, spectrum.peaks.map((peak) => peak.ppm))));
  }
  sections.push({
    kind: "keyValue",
    title: "Puzzle",
    rows: [
      ...rounded.map((spectrum) => ({ label: `${nucleusLabel(spectrum.nucleus)} peaks`, value: String(spectrum.peaks.length) })),
      { label: "Formula hint", value: formula ?? "not available on this host" },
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
