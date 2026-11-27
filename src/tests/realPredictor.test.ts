/**
 * End-to-end tests with the real OclHosePredictor from @chemdraft/plugin-nmr-predictor v0.2.0 and its
 * bundled nmrshiftdb2-derived database. They take a few seconds (the database is parsed once); set
 * SKIP_SLOW_TESTS=1 to skip them. `npm test` runs them.
 */
import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { createGameCommands } from "../application/game";
import { PREDICTION_OPTIONS, sharedOclPredictor } from "../application/predictor";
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

slow("real predictor (slow)", () => {
  it("predicts ethanol's 1H spectrum end to end", { timeout: 60_000 }, async () => {
    const predictor = await sharedOclPredictor();
    expect(await sharedOclPredictor()).toBe(predictor); // module-level singleton

    const result = await predictor.predict({
      structure: { format: "smiles", value: "CCO" },
      nuclei: ["1H"],
      options: PREDICTION_OPTIONS
    });
    const [spectrum] = predictionToSpectra(result, ["1H"]);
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
      getPredictor: sharedOclPredictor,
      starterCodes: [STARTER_PUZZLES.codes[ethanolIndex]]
    });
    const played = await commands.play(harness.context);
    expect(played).toMatchObject({ ok: true, data: { status: "scored", solved: true } });
    if (played.ok) expect(played.data?.score?.score).toBe(100);
    expect(keyValue(harness.reports.at(-1)!.report, "Solved")).toBe("Yes, in 1 move");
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
      const commands = createGameCommands({ getPredictor: sharedOclPredictor, starterCodes: [STARTER_PUZZLES.codes[index]] });
      const played = await commands.play(harness.context);
      expect(played, smiles).toMatchObject({ ok: true, data: { solved: true } });
      if (played.ok) expect(played.data?.score?.score, smiles).toBe(100);
    }
    expect(readFileSync(STARTER_JSON_PATH, "utf8")).not.toMatch(/"(CCO|CC\(C\)=O|Cc1ccccc1)"/);
  });
});
