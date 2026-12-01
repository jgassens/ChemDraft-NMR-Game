/**
 * Generate src/puzzles/starter.json: the bundled starter levels, metadata and puzzle codes.
 *
 *   pnpm --filter @nmr-game/core generate:starters
 *
 * The answer SMILES live in starter-molecules.json, which is never bundled. Codes carry peaks, a
 * formula hint and salted hashes. The answer names are stored outside the codes for the solve screen.
 * Levels 1-4 were made before the game's rules marker existed: they are generated with the legacy
 * pipeline (LEGACY_PREDICTION_OPTIONS) and the exact `ocl` hash, exactly as they always were, so their
 * codes stay byte-identical. Later levels are made with the current rules, like a teacher's code: the
 * labelled diastereotopic CH2 split, the enantiomer-neutral prediction input, the rules marker and the
 * prediction-input hash (so a racemic answer is solved by either enantiomer or by no wedges). Either way
 * a correct drawing scores 100.
 * Generation is deterministic (fixed per-puzzle salts, no timestamps), so a test regenerates the set
 * with the real predictor and checks the committed JSON is current.
 */
import { writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

import * as OCL from "openchemlib";

import { GAME_RULES_VERSION } from "../src/domain/puzzle";
import {
  createGamePredictor,
  GNN_PREDICTOR_ID,
  LEGACY_PREDICTION_OPTIONS,
  nucleusSource,
  PREDICTION_OPTIONS,
  predictorIdOf,
  type NmrPredictionResult,
  type NmrPredictor
} from "../src/application/predictor";
import type { Nucleus } from "../src/domain/spectrum";
import { encodePuzzleCode } from "../src/puzzles/code";
import { sha256Hex } from "../src/puzzles/encoding";
import { predictionToSpectra } from "../src/puzzles/fromPrediction";
import { hashOclIdCode, hashPredictionInput, oclIdCode, predictionInputIdCode } from "../src/puzzles/identity";
import type { StarterPuzzleFile } from "../src/puzzles/starter";
import source from "./starter-molecules.json";

/** The levels made before the rules marker: generated, and scored, with the legacy pipeline. */
const LEGACY_STARTER_LEVELS: ReadonlySet<number> = new Set([1, 2, 3, 4]);

export const STARTER_SMILES: readonly string[] = source.molecules.map(molecule => molecule.smiles);

const NUCLEI: readonly Nucleus[] = ["1H", "13C"];
export const STARTER_GENERATOR = "scripts/generate-starter-puzzles.ts";
export const STARTER_PREDICTOR =
  "@chemdraft/plugin-nmr-predictor v0.4.0 GnnShiftPredictor (GNN for 1H/13C, HOSE lookup fallback: median, HOSE spheres 4-1) with labelled exchangeable proton estimates and labelled rule-of-thumb diastereotopic CH2 splits";

/**
 * The game's GnnShiftPredictor in Node. Node's fetch cannot read file: URLs, so the model files are
 * read from disk (the plugin worker fetches them from the package instead).
 */
export function createNodeGamePredictor(): Promise<NmrPredictor> {
  return createGamePredictor(
    { fetchAsset: async (url) => new Uint8Array(await readFile(url)) },
    { now: () => "1970-01-01T00:00:00.000Z" }
  );
}

/** Throw unless every nucleus a starter stores was produced by the GNN (see nucleusSource). */
export function assertGnnStarter(result: NmrPredictionResult, nuclei: readonly Nucleus[], index: number): void {
  if (nuclei.length === 0) throw new Error(`starter ${index + 1} has no peaks`);
  for (const nucleus of nuclei) {
    const source = nucleusSource(result, nucleus);
    if (source !== "gnn") {
      throw new Error(`starter ${index + 1}: the ${nucleus} peaks came from the HOSE lookup (${source}), not the GNN`);
    }
  }
  if (predictorIdOf(result, nuclei) !== GNN_PREDICTOR_ID) throw new Error(`starter ${index + 1} is not all GNN`);
}

/** A fixed salt per puzzle position so the generated file is reproducible. */
async function starterSalt(index: number): Promise<string> {
  return (await sha256Hex(`spectrum-match-starter-v1:${index}`)).slice(0, 16);
}

export async function generateStarterPuzzles(): Promise<StarterPuzzleFile> {
  const predictor = await createNodeGamePredictor();
  const codes: string[] = [];
  for (const [index, { smiles, name, level }] of source.molecules.entries()) {
    const legacy = LEGACY_STARTER_LEVELS.has(level);
    const result = await predictor.predict({
      structure: { format: "smiles", value: smiles },
      nuclei: NUCLEI,
      options: legacy ? LEGACY_PREDICTION_OPTIONS : PREDICTION_OPTIONS
    });
    const spectra = predictionToSpectra(result, NUCLEI).filter((spectrum) => spectrum.peaks.length > 0);
    // Require an actual GNN resonance for each nucleus, even if the game added a broad singlet.
    try {
      assertGnnStarter(result, NUCLEI, index);
    } catch (error) {
      throw new Error(`${name}: ${error instanceof Error ? error.message : String(error)}`, { cause: error });
    }
    for (const warning of result.warnings) {
      if (warning.code === "NMR_GNN_DECLINED") console.warn(`${name}: ${warning.message}`);
    }
    const salt = await starterSalt(index);
    const formula = OCL.Molecule.fromSmiles(smiles).getMolecularFormula().formula;
    const structure = { format: "smiles", value: smiles } as const;
    const inputId = legacy ? undefined : predictionInputIdCode(structure);
    if (!legacy && inputId === undefined) throw new Error(`${name}: the answer has no exact identity.`);
    codes.push(await encodePuzzleCode(inputId === undefined
      ? { spectra, formula, salt, hashes: { ocl: await hashOclIdCode(salt, oclIdCode(structure)) }, predictor: GNN_PREDICTOR_ID }
      : {
          spectra, formula, salt, predictor: GNN_PREDICTOR_ID, rules: GAME_RULES_VERSION,
          hashes: { predictionInput: await hashPredictionInput(salt, inputId) }
        }));
  }
  return {
    generator: STARTER_GENERATOR,
    predictor: STARTER_PREDICTOR,
    codes,
    levels: source.levels,
    puzzles: source.molecules.map(({ level, name }) => ({ level, name }))
  };
}

export const STARTER_JSON_PATH = fileURLToPath(new URL("../src/puzzles/starter.json", import.meta.url));

export function serializeStarterFile(file: StarterPuzzleFile): string {
  return `${JSON.stringify(file, null, 2)}\n`;
}

const invoked = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (invoked) {
  const file = await generateStarterPuzzles();
  writeFileSync(STARTER_JSON_PATH, serializeStarterFile(file));
  console.log(`wrote ${file.codes.length} starter puzzles to ${STARTER_JSON_PATH}`);
}
