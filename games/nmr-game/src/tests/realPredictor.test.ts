// @vitest-environment node
/**
 * End-to-end tests with the real GnnShiftPredictor from @chemdraft/plugin-nmr-predictor v0.4.0: its
 * ¹H/¹³C GNN models run on ONNX Runtime Web's WebAssembly backend, which also runs in Node, with the
 * bundled nmrshiftdb2-derived HOSE database as fallback. Node's fetch cannot read file: URLs, so the
 * model files are read from disk here (the browser worker fetches them from the app). They take a
 * few seconds; set SKIP_SLOW_TESTS=1 to skip them. `pnpm test:game` runs them.
 */
import { readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  GNN_MODEL_UNAVAILABLE_CODE,
  LEGACY_PREDICTION_OPTIONS,
  PREDICTION_OPTIONS,
  resetSharedPredictorForTests,
  sharedLookupPredictor,
  sharedPredictor
} from "../application/predictor";
import { DIASTEREOTOPIC_SPLIT_NOTE, EXCHANGEABLE_PROTON_NOTE } from "../domain/spectrum";
import { predictionToSpectra } from "../puzzles/fromPrediction";
import { base64UrlDecode } from "../puzzles/encoding";
import { STARTER_PUZZLES } from "../puzzles/starter";
import {
  generateStarterPuzzles,
  serializeStarterFile,
  STARTER_JSON_PATH,
  STARTER_SMILES
} from "../../scripts/generate-starter-puzzles";
import { decodePuzzleCode, roundSpectrum, scoredWithLegacyPipeline } from "../puzzles/code";
import { matchesHashes, oclIdCode, predictionInputIdCode } from "../puzzles/identity";
import { CODE_TOLERANCES, scoreSpectra } from "../scoring";
import { multipletLines } from "../../../../apps/desktop/src/game/ui/spectrumLines";

/**
 * The ethanol starter as issued at 0fb7e89, before the game added exchangeable-proton estimates: its
 * ¹H target has only the CH2 and CH3 peaks.
 */
const ETHANOL_CODE_0FB7E89 = "SM4.eyJkIjp7Im4iOlsiMUgiLCIxM0MiXSwicCI6eyIxSCI6W1szLjY0LDIsInEiLFs3XV0sWzEuMiwzLCJ0IixbN11dXSwiMTNDIjpbWzU4LDFdLFsxOC43LDFdXX0sInMiOiJhODg0MzViY2ExMDhjMjBmIiwiaCI6eyJvIjoiYzg3OWQ4ZWZiYjYxNTljNDBjYmU3NzVlYWYzMWYyZmE0ZmY4ZGFmNzMzYWM3MjZkNDExYjY1YzFmOTU0YzkyOSJ9LCJhIjp7IjFIIjpbWzEsMS4wOV1dLCIxM0MiOltbMSwxMy45XV19LCJ2IjoiZ25uLTAuNC4wIiwiZiI6IkMySDZPIn0sImMiOiJjMmYwZDI0YzZjOTVkZDVhIn0";

/**
 * (S)-2-butanol drawn with a wedge (CC[C@H](C)O), made with the pipeline of 0f279a7 (before the split and
 * the enantiomer-neutral input): the pinned GnnShiftPredictor on the drawing as drawn, then the game's
 * exchangeable-proton estimates. Its ¹H shifts (3.66, 1.46, 1.14, 0.92) differ from unwedged 2-butanol's.
 */
const PRE_SPLIT_WEDGED_2_BUTANOL_CODE = "SM4.eyJkIjp7Im4iOlsiMUgiLCIxM0MiXSwicCI6eyIxSCI6W1szLjY2LDEsInNleHQiLFs3XV0sWzIsMSwiYnIgcyIsW11dLFsxLjQ2LDIsInF1aW50IixbN11dLFsxLjE0LDMsImQiLFs3XV0sWzAuOTIsMywidCIsWzddXV0sIjEzQyI6W1s2OS4xLDFdLFszMS45LDFdLFsyMy4yLDFdLFs5LjgsMV1dfSwicyI6InByZS1zcGxpdC13ZWRnZWQiLCJoIjp7Im8iOiJkZDhkMTc1MTcwNTBkNDIzYThkMGY5ZTI0MWE0NWJkMDkwYjNiN2I0ZTRmMTRiMGRlYzI2OTQ4NDNhZjNkNTk0In0sImUiOnsiMUgiOlsxXX0sImEiOnsiMUgiOltbMCwzLjgyXSxbMiwxLjU2XSxbMywxLjE3XSxbNCwwLjldXSwiMTNDIjpbWzAsNjcuMV0sWzEsMjYuMl0sWzIsMjMuNF0sWzMsMTEuNF1dfSwieCI6W1sxLCJhbGNvaG9sIl1dLCJ2IjoiZ25uLTAuNC4wIn0sImMiOiJjOTAyOGY2YWUzMjM2OWQwIn0";

async function scoreCode(code: string, smiles: string) {
  const puzzle = await decodePuzzleCode(code);
  const structure = { format: "smiles", value: smiles } as const;
  const nuclei = puzzle.spectra.map(spectrum => spectrum.nucleus);
  const options = scoredWithLegacyPipeline(puzzle) ? LEGACY_PREDICTION_OPTIONS : PREDICTION_OPTIONS;
  const result = await (await sharedPredictor()).predict({ structure, nuclei, options });
  const predicted = predictionToSpectra(result, nuclei).map(roundSpectrum);
  return {
    score: scoreSpectra(predicted, puzzle.spectra, CODE_TOLERANCES).score,
    solved: await matchesHashes(puzzle.salt!, puzzle.hashes!, {
      oclIdCode: oclIdCode(structure), predictionInputIdCode: predictionInputIdCode(structure)
    }),
    nuclei: scoreSpectra(predicted, puzzle.spectra, CODE_TOLERANCES).nuclei.map(({ nucleus, score }) => ({ nucleus, score }))
  };
}

async function scoreStarter(index: number, smiles: string) {
  const { score, solved } = await scoreCode(STARTER_PUZZLES.codes[index], smiles);
  return { score, solved };
}

const slow = describe.skipIf(Boolean(process.env.SKIP_SLOW_TESTS));

// ONNX Runtime Web's Emscripten loader sets globalThis.Worker in Node; undo it afterwards.
const hadWorker = "Worker" in globalThis;
const previousWorker = (globalThis as { Worker?: unknown }).Worker;

slow("real predictor (slow)", () => {
  beforeAll(() => resetSharedPredictorForTests({ fetchAsset: async (url) => new Uint8Array(await readFile(url)) }));
  afterAll(() => {
    resetSharedPredictorForTests();
    if (hadWorker) (globalThis as { Worker?: unknown }).Worker = previousWorker;
    else delete (globalThis as { Worker?: unknown }).Worker;
  });

  it("predicts ethanol's 1H spectrum through the GNN end to end", { timeout: 60_000 }, async () => {
    const predictor = await sharedPredictor();
    expect(await sharedPredictor()).toBe(predictor); // module-level singleton

    const result = await predictor.predict({
      structure: { format: "smiles", value: "CCO" },
      nuclei: ["1H"],
      options: PREDICTION_OPTIONS
    });
    expect(result.warnings.map((warning) => warning.code)).not.toContain(GNN_MODEL_UNAVAILABLE_CODE);
    expect(result.backend).toMatchObject({ method: "gnn", model: { id: "chemdraft.gnn-shift", version: "nmrexp-02" } });
    const modelPeaks = result.resonances.filter(resonance => resonance.source === "model");
    expect(modelPeaks).toHaveLength(2);
    for (const resonance of modelPeaks) {
      expect(resonance.method).toBe("GNN prediction");
      expect(resonance).toMatchObject({ source: "model", evidence: { method: "gnn" } });
      expect(["high", "medium", "low"]).toContain(resonance.tier);
      expect(resonance.crossCheck).toBeUndefined();
    }
    const [spectrum] = predictionToSpectra(result, ["1H"]);
    const [ch2, oh, ch3] = spectrum.peaks;
    expect(spectrum.peaks).toHaveLength(3);
    expect(oh).toEqual({
      ppm: 2, nH: 1, multiplicity: "br s", jHz: [], exchangeable: true,
      exchangeableKind: "alcohol", estimate: true, estimated: true, note: EXCHANGEABLE_PROTON_NOTE
    });
    expect(ch2).toMatchObject({ nH: 2, multiplicity: "q" });
    expect(ch3).toMatchObject({ nH: 3, multiplicity: "t" });
    expect(ch2.ppm).toBeGreaterThan(3.3);
    expect(ch2.ppm).toBeLessThan(4.0);
    expect(ch3.ppm).toBeGreaterThan(0.9);
    expect(ch3.ppm).toBeLessThan(1.5);
    expect(ch3.jHz?.[0]).toBeGreaterThan(5);

    const ethanolIndex = STARTER_SMILES.indexOf("CCO");
    expect(await scoreStarter(ethanolIndex, "CCO")).toEqual({ score: 100, solved: true });
  });

  it("scores an ethanol code issued before exchangeable estimates exactly as it was made", { timeout: 60_000 }, async () => {
    const puzzle = await decodePuzzleCode(ETHANOL_CODE_0FB7E89);
    expect(puzzle.predictor).toBe("gnn-0.4.0");
    expect(puzzle.spectra.find(spectrum => spectrum.nucleus === "1H")?.peaks.some(peak => peak.exchangeable)).toBe(false);
    expect(await scoreCode(ETHANOL_CODE_0FB7E89, "CCO")).toEqual({
      score: 100,
      solved: true,
      nuclei: [{ nucleus: "1H", score: 100 }, { nucleus: "13C", score: 100 }]
    });
    // The added OH estimate is still on the live prediction; it is only left out of this score.
    const result = await (await sharedPredictor()).predict({
      structure: { format: "smiles", value: "CCO" }, nuclei: ["1H"], options: PREDICTION_OPTIONS
    });
    expect(predictionToSpectra(result, ["1H"])[0].peaks.filter(peak => peak.exchangeable)).toHaveLength(1);
  });

  it("includes the acid OH with the same estimate in the model and lookup paths", { timeout: 60_000 }, async () => {
    const structure = { format: "smiles", value: "CCC(=O)O" } as const;
    for (const predictor of [await sharedPredictor(), await sharedLookupPredictor()]) {
      const result = await predictor.predict({ structure, nuclei: ["1H"], options: PREDICTION_OPTIONS });
      const [spectrum] = predictionToSpectra(result, ["1H"]);
      expect(spectrum.peaks.filter(peak => peak.exchangeable)).toEqual([{
        ppm: 11, nH: 1, multiplicity: "br s", jHz: [], exchangeable: true,
        exchangeableKind: "carboxylic-acid", estimate: true, estimated: true, note: EXCHANGEABLE_PROTON_NOTE
      }]);
      expect(result.warnings.map(warning => warning.code)).not.toContain("NMR_LABILE_PROTON_OMITTED");
    }
  });

  it("preserves a predictor-provided OH shift and its model provenance", { timeout: 60_000 }, async () => {
    const result = await (await sharedPredictor()).predict({
      structure: { format: "smiles", value: "CCO" },
      nuclei: ["1H"],
      options: { ...PREDICTION_OPTIONS, ignoreLabileHydrogens: false }
    });
    const modelOh = result.resonances.find(resonance => resonance.atomRefs.some(ref => ref.sourceAtomIndex === 2));
    expect(modelOh).toMatchObject({ source: "model" });
    const [spectrum] = predictionToSpectra(result, ["1H"]);
    expect(spectrum.peaks.filter(peak => peak.exchangeable)).toHaveLength(1);
    const oh = spectrum.peaks.find(peak => peak.exchangeable);
    expect(oh).toMatchObject({ ppm: modelOh?.deltaPpm, nH: 1, multiplicity: "br s", jHz: [] });
    expect(oh?.estimate).toBeUndefined();
    expect(oh?.estimated).toBeUndefined();
  });

  it("never loads the 19F model or reads a 31P table for the game's 1H/13C requests", { timeout: 60_000 }, async () => {
    const requested: string[] = [];
    resetSharedPredictorForTests({
      fetchAsset: async (url) => {
        requested.push(url.pathname.split("/").pop()!);
        return new Uint8Array(await readFile(url));
      }
    });
    try {
      const predictor = await sharedPredictor();
      const result = await predictor.predict({
        structure: { format: "smiles", value: "CC(F)(F)F" },
        nuclei: ["1H", "13C"],
        options: PREDICTION_OPTIONS
      });
      expect(result.resonances.every((resonance) => resonance.nucleus === "1H" || resonance.nucleus === "13C")).toBe(true);
      expect(requested.sort()).toEqual(["13C.fp16.onnx", "1H.fp16.onnx"]);
      const p = await predictor.predict({ structure: { format: "smiles", value: "CP(C)C" }, nuclei: ["31P"], options: PREDICTION_OPTIONS });
      expect(p.resonances).toHaveLength(0); // the game switches the ³¹P table off
    } finally {
      resetSharedPredictorForTests({ fetchAsset: async (url) => new Uint8Array(await readFile(url)) });
    }
  });

  it("splits a diastereotopic CH2 in the live spectrum and solves a racemic starter with either enantiomer", { timeout: 60_000 }, async () => {
    const index = STARTER_SMILES.indexOf("CCC(C)O");
    const puzzle = await decodePuzzleCode(STARTER_PUZZLES.codes[index]);
    const split = puzzle.spectra[0].peaks.filter(peak => peak.diastereotopic);
    expect(split).toHaveLength(2);
    for (const peak of split) expect(peak).toMatchObject({ nH: 1, estimated: true, estimate: true, note: DIASTEREOTOPIC_SPLIT_NOTE });
    for (const drawn of ["CCC(C)O", "CC[C@H](C)O", "CC[C@@H](C)O"]) {
      const structure = { format: "smiles", value: drawn } as const;
      const result = await (await sharedPredictor()).predict({ structure, nuclei: ["1H", "13C"], options: PREDICTION_OPTIONS });
      expect(result.warnings.map(warning => warning.message)).toContain(DIASTEREOTOPIC_SPLIT_NOTE);
      const predicted = predictionToSpectra(result, ["1H", "13C"]).map(roundSpectrum);
      expect(scoreSpectra(predicted, puzzle.spectra, CODE_TOLERANCES).score, drawn).toBe(100);
      expect(await matchesHashes(puzzle.salt!, puzzle.hashes!, { predictionInputIdCode: predictionInputIdCode(structure) }), drawn).toBe(true);
    }
  });

  it("scores a code made before the rules marker with exactly the pipeline it was made with", { timeout: 60_000 }, async () => {
    // Made by the predictor before the split existed (SM4, no `g`): 2-butanol, propene, and (S)-2-butanol
    // drawn with a wedge, made with 0f279a7's pipeline (the drawing predicted as drawn).
    const fixtures: [string, string][] = [
      ["CCC(C)O", "SM4.eyJkIjp7Im4iOlsiMUgiLCIxM0MiXSwicCI6eyIxSCI6W1szLjY0LDEsInNleHQiLFs3XV0sWzIsMSwiYnIgcyIsW11dLFsxLjQyLDIsInF1aW50IixbN11dLFsxLjE1LDMsImQiLFs3XV0sWzAuOTUsMywidCIsWzddXV0sIjEzQyI6W1s2OC45LDFdLFszMiwxXSxbMjMuMywxXSxbOS43LDFdXX0sInMiOiJwcmUtc3BsaXQtZml4dHVyZSIsImgiOnsibyI6IjMxNjBlNzRjYTFmNDA3Y2I3NzFiYzAxN2I1OGFkMTY0MDljZjVlZDlkNjE1YTFlNTkwYTAwNjQ2NGQwNzU3YzEifSwiZSI6eyIxSCI6WzFdfSwiYSI6eyIxSCI6W1swLDMuODJdLFsyLDEuNTZdLFszLDEuMTddLFs0LDAuOV1dLCIxM0MiOltbMCw2Ny4xXSxbMSwyNi4yXSxbMiwyMy40XSxbMywxMS40XV19LCJ4IjpbWzEsImFsY29ob2wiXV0sInYiOiJnbm4tMC40LjAifSwiYyI6IjU4N2UyZDAzNTYyMWRhNjcifQ"],
      ["CC[C@H](C)O", PRE_SPLIT_WEDGED_2_BUTANOL_CODE],
      ["C=CC", "SM4.eyJkIjp7Im4iOlsiMUgiLCIxM0MiXSwicCI6eyIxSCI6W1s1Ljc3LDEsInNleHQiLFs3XV0sWzUuMSwyLCJkIixbN11dLFsxLjY3LDMsImQiLFs3XV1dLCIxM0MiOltbMTM1LDFdLFsxMTUuMywxXSxbMTguOSwxXV19LCJzIjoicHJlLXNwbGl0LWZpeHR1cmUiLCJoIjp7Im8iOiJhOGMwNmYwMTRjYzA5YWFhNGI0YTQzNDk5MTRjNzJhZjUxODE0Y2Q2OThiYmU1OGEwNDFhNjBlM2MxODA3YjgwIn0sImEiOnsiMUgiOltbMSw1LjIyXSxbMiwxLjE1XV0sIjEzQyI6W1sxLDExNi4yXSxbMiwxOS4yXV19LCJ2IjoiZ25uLTAuNC4wIn0sImMiOiI5NTU4ZjVlYTg0ZWVjZjFhIn0"]
    ];
    const predictor = await sharedPredictor();
    for (const [answer, code] of fixtures) {
      const puzzle = await decodePuzzleCode(code);
      expect(scoredWithLegacyPipeline(puzzle), answer).toBe(true);
      const structure = { format: "smiles", value: answer } as const;
      const score = async (options: typeof PREDICTION_OPTIONS) => scoreSpectra(
        predictionToSpectra(await predictor.predict({ structure, nuclei: ["1H", "13C"], options }), ["1H", "13C"]).map(roundSpectrum),
        puzzle.spectra, CODE_TOLERANCES
      ).score;
      expect(await score(LEGACY_PREDICTION_OPTIONS), answer).toBe(100);
      expect(await scoreCode(code, answer), answer).toEqual(expect.objectContaining({ score: 100, solved: true }));
      // The current rules (split, enantiomer-neutral input) do not reproduce an old target.
      expect(await score(PREDICTION_OPTIONS), answer).toBeLessThan(100);
    }
    // The wedged code: the GNN reads the drawn configuration, so the legacy input must not be normalized
    // (the wedge stripped, as the current rules do for a lone stereocentre).
    const wedged = await decodePuzzleCode(PRE_SPLIT_WEDGED_2_BUTANOL_CODE);
    const unwedged = await predictor.predict({ structure: { format: "smiles", value: "CCC(C)O" }, nuclei: ["1H", "13C"], options: LEGACY_PREDICTION_OPTIONS });
    expect(scoreSpectra(predictionToSpectra(unwedged, ["1H", "13C"]).map(roundSpectrum), wedged.spectra, CODE_TOLERANCES).score).toBeLessThan(100);
    // Only the explicit marker selects the current rules: a new code of the same molecule carries it.
    const index = STARTER_SMILES.indexOf("CCC(C)O");
    expect(scoredWithLegacyPipeline(await decodePuzzleCode(STARTER_PUZZLES.codes[index]))).toBe(false);
  });

  it("keeps the committed starter set identical to a fresh generation", { timeout: 120_000 }, async () => {
    const regenerated = serializeStarterFile(await generateStarterPuzzles());
    expect(readFileSync(STARTER_JSON_PATH, "utf8")).toBe(regenerated);
  });

  it("draws a starter's m peaks in the target exactly as the live trace of the same molecule", { timeout: 120_000 }, async () => {
    let checked = 0;
    for (const [index, smiles] of STARTER_SMILES.entries()) {
      const puzzle = await decodePuzzleCode(STARTER_PUZZLES.codes[index]);
      const target = puzzle.spectra.find(spectrum => spectrum.nucleus === "1H")!;
      if (!target.peaks.some(peak => peak.multiplicity === "m" && peak.jPartners)) continue;
      const options = scoredWithLegacyPipeline(puzzle) ? LEGACY_PREDICTION_OPTIONS : PREDICTION_OPTIONS;
      const result = await (await sharedPredictor()).predict({
        structure: { format: "smiles", value: smiles }, nuclei: puzzle.spectra.map(spectrum => spectrum.nucleus), options
      });
      // The live trace of a code puzzle is drawn from the rounded prediction (GameController).
      const live = predictionToSpectra(result, ["1H", "13C"]).map(roundSpectrum).find(spectrum => spectrum.nucleus === "1H")!;
      const lines = (peaks: typeof target.peaks) => peaks.flatMap(peak => multipletLines(peak, "1H"));
      const targetLines = lines(target.peaks);
      expect(targetLines.length, smiles).toBeGreaterThan(target.peaks.length);
      expect(targetLines, smiles).toEqual(lines(live.peaks));
      checked += 1;
    }
    expect(checked).toBeGreaterThan(0);
  });

  it("solves every starter puzzle with its own answer, and no code contains its answer", { timeout: 120_000 }, async () => {
    expect(STARTER_PUZZLES.codes).toHaveLength(STARTER_SMILES.length);
    for (const [index, smiles] of STARTER_SMILES.entries()) {
      const json = base64UrlDecode(STARTER_PUZZLES.codes[index].slice(4))!;
      expect(json).not.toContain(smiles);
      expect(await scoreStarter(index, smiles), smiles).toEqual({ score: 100, solved: true });
    }
    expect(readFileSync(STARTER_JSON_PATH, "utf8")).not.toMatch(/"(CCO|CC\(C\)=O|Cc1ccccc1)"/);
  });
});
