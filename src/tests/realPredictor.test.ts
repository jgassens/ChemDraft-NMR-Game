// @vitest-environment node
/**
 * End-to-end tests with the real GnnShiftPredictor from @chemdraft/plugin-nmr-predictor v0.4.0: its
 * ¹H/¹³C GNN models run on ONNX Runtime Web's WebAssembly backend, which also runs in Node, with the
 * bundled nmrshiftdb2-derived HOSE database as fallback. Node's fetch cannot read file: URLs, so the
 * model files are read from disk here (the plugin worker fetches them from the package). They take a
 * few seconds; set SKIP_SLOW_TESTS=1 to skip them. `npm test` runs them.
 */
import { readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createGameCommands } from "../application/game";
import {
  GNN_MODEL_UNAVAILABLE_CODE,
  PREDICTION_OPTIONS,
  resetSharedPredictorForTests,
  sharedPredictor
} from "../application/predictor";
import { predictionToSpectra } from "../puzzles/fromPrediction";
import { base64UrlDecode } from "../puzzles/encoding";
import { STARTER_PUZZLES } from "../puzzles/starter";
import {
  generateStarterPuzzles,
  serializeStarterFile,
  STARTER_JSON_PATH,
  STARTER_SMILES
} from "../../scripts/generate-starter-puzzles";
import { keyValue, makeHarness, molecule } from "./harness";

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
    expect(result.resonances.map((resonance) => resonance.method)).toEqual(["GNN prediction", "GNN prediction"]);
    for (const resonance of result.resonances) {
      expect(resonance).toMatchObject({ source: "model", evidence: { method: "gnn" } });
      expect(["high", "medium", "low"]).toContain(resonance.tier);
      expect(resonance.crossCheck).toBeUndefined();
    }
    const [spectrum] = predictionToSpectra(result, ["1H"]);
    expect(spectrum.peaks.some((peak) => peak.estimated)).toBe(false);
    // OH is labile and omitted by the predictor's options; CH2 and CH3 remain.
    expect(spectrum.peaks).toHaveLength(2);
    const [ch2, ch3] = spectrum.peaks;
    expect(ch2).toMatchObject({ nH: 2, multiplicity: "q" });
    expect(ch3).toMatchObject({ nH: 3, multiplicity: "t" });
    expect(ch2.ppm).toBeGreaterThan(3.3);
    expect(ch2.ppm).toBeLessThan(4.0);
    expect(ch3.ppm).toBeGreaterThan(0.9);
    expect(ch3.ppm).toBeLessThan(1.5);
    expect(ch3.jHz?.[0]).toBeGreaterThan(5);

    // Through the play command: ethanol drawn against the ethanol starter puzzle.
    const ethanolIndex = STARTER_SMILES.indexOf("CCO");
    const harness = makeHarness({ molecules: [molecule("CCO")] });
    const commands = createGameCommands({
      getPredictor: sharedPredictor,
      starterCodes: [STARTER_PUZZLES.codes[ethanolIndex]]
    });
    const played = await commands.play(harness.context);
    expect(played).toMatchObject({ ok: true, data: { status: "scored", solved: true } });
    if (played.ok) expect(played.data?.score?.score).toBe(100);
    expect(keyValue(harness.reports.at(-1)!.report, "Solved")).toBe("Yes, in 1 move");
    expect(JSON.stringify(harness.reports.at(-1)!.report)).not.toMatch(/older predictor|could not load/);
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

  it("keeps the committed starter set identical to a fresh generation", { timeout: 120_000 }, async () => {
    const regenerated = serializeStarterFile(await generateStarterPuzzles());
    expect(readFileSync(STARTER_JSON_PATH, "utf8")).toBe(regenerated);
  });

  it("solves every starter puzzle with its own answer, and no code contains its answer", { timeout: 120_000 }, async () => {
    expect(STARTER_PUZZLES.codes).toHaveLength(STARTER_SMILES.length);
    for (const [index, smiles] of STARTER_SMILES.entries()) {
      const json = base64UrlDecode(STARTER_PUZZLES.codes[index].slice(4))!;
      expect(json).not.toContain(smiles);
      const harness = makeHarness({ molecules: [molecule(smiles)] });
      const commands = createGameCommands({ getPredictor: sharedPredictor, starterCodes: [STARTER_PUZZLES.codes[index]] });
      const played = await commands.play(harness.context);
      expect(played, smiles).toMatchObject({ ok: true, data: { solved: true } });
      if (played.ok) expect(played.data?.score?.score, smiles).toBe(100);
    }
    expect(readFileSync(STARTER_JSON_PATH, "utf8")).not.toMatch(/"(CCO|CC\(C\)=O|Cc1ccccc1)"/);
  });
});
