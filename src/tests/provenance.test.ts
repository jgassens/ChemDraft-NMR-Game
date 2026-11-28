/**
 * Provenance per nucleus: the predictor id, captions, notices and the board's "Prediction" row come
 * from what actually produced each nucleus's resonances (GnnShiftPredictor v0.4.0 labels every GNN value
 * "GNN prediction"; its NMR_GNN_MODEL_UNAVAILABLE / NMR_GNN_INFERENCE_FAILED warnings name a nucleus).
 */
import type { PluginLinkedFigureSection, PluginPanelReport } from "@chemdraft/plugin-api";
import { describe, expect, it } from "vitest";

import { createGameCommands, type GameServices } from "../application/game";
import {
  combinePredictorIds,
  LOOKUP_BACKEND_ID,
  nucleusSource,
  predictorForNucleus,
  predictorIdOf,
  restrictPredictorId
} from "../application/predictor";
import type { Spectrum } from "../domain/spectrum";
import { decodePuzzleCode, encodePuzzleCode } from "../puzzles/code";
import { hashOclIdCode, oclIdCode } from "../puzzles/identity";
import { MODEL_UNAVAILABLE_NOTICE, modelFallbackNotice, predictionLabel, predictorMismatchText } from "../report/board";
import { predictedFigure, sharedDomain, targetFigure } from "../report/figures";
import { assertGnnStarter } from "../../scripts/generate-starter-puzzles";
import { fakeResult, FakePredictor, keyValue, makeHarness, molecule, sectionTexts, type FakeSources } from "./harness";

const ETHANOL: Spectrum[] = [
  { nucleus: "1H", peaks: [{ ppm: 3.69, nH: 2, multiplicity: "q", jHz: [7.1] }, { ppm: 1.22, nH: 3, multiplicity: "t", jHz: [7.1] }] },
  { nucleus: "13C", peaks: [{ ppm: 58.3, nC: 1 }, { ppm: 18.4, nC: 1, alternativePpm: 18.9 }] }
];

const MIXED = "h.hose-0.4.0.c.gnn-0.4.0";

function caption(nucleus: "1H" | "13C", sources: FakeSources): string {
  const result = fakeResult(ETHANOL, [], { sources });
  return predictedFigure(result, nucleus, { min: 0, max: 100 }).caption ?? "";
}

describe("per-nucleus provenance of a result", () => {
  it("mixed: ¹H from the HOSE fallback (model could not load), ¹³C from the GNN", () => {
    const result = fakeResult(ETHANOL, [], { sources: { "1H": "model-unavailable" } });
    expect(nucleusSource(result, "1H")).toBe("model-unavailable");
    expect(nucleusSource(result, "13C")).toBe("gnn");
    expect(predictorIdOf(result)).toBe(MIXED);
    expect(predictorIdOf(result, ["13C"])).toBe("gnn-0.4.0");
    expect(predictorIdOf(result, ["1H"])).toBe("hose-0.4.0");
    expect(predictorForNucleus(MIXED, "1H")).toBe("hose-0.4.0");
    expect(predictorForNucleus(MIXED, "13C")).toBe("gnn-0.4.0");
    expect(restrictPredictorId(MIXED, ["13C"])).toBe("gnn-0.4.0");

    expect(caption("1H", { "1H": "model-unavailable" })).toMatch(/because the neural-network model could not load/);
    expect(caption("13C", { "1H": "model-unavailable" })).toMatch(/graph neural network trained on NMRShiftDB2/);
    const notice = modelFallbackNotice(result)!;
    expect(notice).toBe("The ¹H neural-network model could not load in this browser; ¹H shifts come from the HOSE lookup.");
    expect(predictionLabel("model", result)).toBe(
      "Model chosen; ¹H: lookup tables (hose-0.4.0) because the model could not load; ¹³C: model (gnn-0.4.0)"
    );
  });

  it("inference failed: HOSE shifts for that nucleus are never stamped gnn-0.4.0", () => {
    const both = fakeResult(ETHANOL, [], { sources: { "1H": "inference-failed", "13C": "inference-failed" } });
    expect(nucleusSource(both, "1H")).toBe("inference-failed");
    expect(predictorIdOf(both)).toBe("hose-0.4.0");
    expect(caption("13C", { "13C": "inference-failed" })).toMatch(/because the neural-network model failed to run/);
    expect(modelFallbackNotice(both)).toBe(
      "The ¹H neural-network model failed to run; ¹H shifts come from the HOSE lookup. " +
        "The ¹³C neural-network model failed to run; ¹³C shifts come from the HOSE lookup."
    );
    expect(predictionLabel("model", both)).toBe(
      "Model chosen; this spectrum used lookup tables (hose-0.4.0) because the model failed to run"
    );

    const carbonOnly = fakeResult(ETHANOL, [], { sources: { "13C": "inference-failed" } });
    expect(predictorIdOf(carbonOnly)).toBe("h.gnn-0.4.0.c.hose-0.4.0");
  });

  it("all GNN: gnn-0.4.0, no notice, 'Model (gnn-0.4.0)'", () => {
    const result = fakeResult(ETHANOL);
    expect(predictorIdOf(result)).toBe("gnn-0.4.0");
    expect(modelFallbackNotice(result)).toBeUndefined();
    expect(predictionLabel("model", result)).toBe("Model (gnn-0.4.0)");
  });

  it("all HOSE because the model could not load: hose-0.4.0 and the plain notice", () => {
    const result = fakeResult(ETHANOL, [], { sources: { "1H": "model-unavailable", "13C": "model-unavailable" } });
    expect(predictorIdOf(result)).toBe("hose-0.4.0");
    expect(modelFallbackNotice(result)).toBe(MODEL_UNAVAILABLE_NOTICE);
    expect(predictionLabel("model", result)).toBe(
      "Model chosen; this spectrum used lookup tables (hose-0.4.0) because the model could not load"
    );
  });

  it("the lookup tables the student chose: hose-0.4.0 and no model notice", () => {
    const result = { ...fakeResult(ETHANOL, [], { sources: { "1H": "model-declined", "13C": "model-declined" } }), backend: { id: LOOKUP_BACKEND_ID, version: "0", method: "hose" } };
    expect(nucleusSource(result, "1H")).toBe("lookup");
    expect(predictorIdOf(result)).toBe("hose-0.4.0");
    expect(modelFallbackNotice(result)).toBeUndefined();
    expect(predictionLabel("lookup", result)).toBe("Lookup tables (hose-0.4.0)");
  });

  it("a nucleus whose every atom the running GNN declined stays gnn-0.4.0 and says so", () => {
    const result = fakeResult(ETHANOL, [], { sources: { "13C": "model-declined" } });
    expect(nucleusSource(result, "13C")).toBe("model-declined");
    expect(predictorIdOf(result)).toBe("gnn-0.4.0");
    expect(modelFallbackNotice(result)).toBeUndefined();
    expect(caption("13C", { "13C": "model-declined" })).toMatch(/declined every atom of this spectrum/);
    expect(predictionLabel("model", result)).toBe(
      "Model chosen; ¹H: model (gnn-0.4.0); ¹³C: model (gnn-0.4.0), which declined every atom, so lookup values"
    );
  });

  it("combines ids only when they differ", () => {
    expect(combinePredictorIds([["1H", "gnn-0.4.0"], ["13C", "gnn-0.4.0"]])).toBe("gnn-0.4.0");
    expect(combinePredictorIds([["13C", "gnn-0.4.0"], ["1H", "hose-0.4.0"]])).toBe(MIXED);
  });
});

describe("a mixed predictor id in a puzzle code", () => {
  it("encodes and decodes as SM4, and each target figure uses its own nucleus's comparison labels", async () => {
    const code = await encodePuzzleCode({ predictor: MIXED, spectra: ETHANOL, salt: "s", hashes: {} });
    expect(code.startsWith("SM4.")).toBe(true);
    const puzzle = await decodePuzzleCode(code);
    expect(puzzle.predictor).toBe(MIXED);
    const carbon = targetFigure(puzzle.spectra[1], "code", sharedDomain("13C", [18.4, 58.3]), puzzle.predictor);
    expect(carbon.spectrum.comparison?.primaryLabel).toBe("GNN");
  });
});

describe("makePuzzle stamps what produced each nucleus", () => {
  async function make(sources: FakeSources) {
    const predictor = new FakePredictor({ CCO: ETHANOL });
    predictor.sources = sources;
    const services: GameServices = { getPredictor: async () => predictor, starterCodes: [], randomSalt: () => "salt" };
    const harness = makeHarness({ selection: [molecule("CCO")] });
    const made = await createGameCommands(services).makePuzzle(harness.context);
    expect(made.ok).toBe(true);
    const code = (made as { data: { code: string } }).data.code;
    return { predictor: (await decodePuzzleCode(code)).predictor, report: harness.reports.at(-1)!.report };
  }

  it("mixed ¹H HOSE + ¹³C GNN", async () => {
    const { predictor, report } = await make({ "1H": "model-unavailable" });
    expect(predictor).toBe(MIXED);
    expect(keyValue(report, "Predictor")).toBe(MIXED);
    expect(sectionTexts(report)).toContain("The ¹H neural-network model could not load");
  });

  it("inference failed for both", async () => {
    expect((await make({ "1H": "inference-failed", "13C": "inference-failed" })).predictor).toBe("hose-0.4.0");
  });

  it("all GNN", async () => {
    const { predictor, report } = await make({});
    expect(predictor).toBe("gnn-0.4.0");
    expect(sectionTexts(report)).not.toMatch(/could not load|failed to run/);
  });

  it("all HOSE", async () => {
    const { predictor, report } = await make({ "1H": "model-unavailable", "13C": "model-unavailable" });
    expect(predictor).toBe("hose-0.4.0");
    expect(sectionTexts(report)).toContain(MODEL_UNAVAILABLE_NOTICE);
  });
});

describe("the board reports what produced the shown spectrum", () => {
  async function board(sources: FakeSources, predictorId = "gnn-0.4.0"): Promise<PluginPanelReport> {
    const predictor = new FakePredictor({ CCO: ETHANOL });
    predictor.sources = sources;
    const code = await encodePuzzleCode({
      predictor: predictorId,
      spectra: ETHANOL,
      salt: "s",
      hashes: { ocl: await hashOclIdCode("s", oclIdCode({ format: "smiles", value: "CCO" })) }
    });
    const services: GameServices = { getPredictor: async () => predictor, starterCodes: [code] };
    const harness = makeHarness({ molecules: [molecule("CCO")] });
    await createGameCommands(services).useModel(harness.context);
    return harness.reports.at(-1)!.report;
  }

  it("model chosen, fell back for ¹H: the row and the mismatch line say so per nucleus", async () => {
    const report = await board({ "1H": "model-unavailable" });
    expect(keyValue(report, "Prediction")).toBe(
      "Model chosen; ¹H: lookup tables (hose-0.4.0) because the model could not load; ¹³C: model (gnn-0.4.0)"
    );
    const texts = sectionTexts(report);
    expect(texts).toContain(`made with a different predictor (gnn-0.4.0; now ${MIXED})`);
    const predicted = report.sections.filter(
      (section): section is PluginLinkedFigureSection => section.kind === "linkedFigure" && (section.title ?? "").startsWith("Your molecule")
    );
    expect(predicted[0].caption).toMatch(/could not load/);
    expect(predicted[1].caption).toMatch(/graph neural network/);
  });

  it("model chosen, everything fell back: the row says the lookup tables were used", async () => {
    const report = await board({ "1H": "model-unavailable", "13C": "model-unavailable" });
    expect(keyValue(report, "Prediction")).toBe(
      "Model chosen; this spectrum used lookup tables (hose-0.4.0) because the model could not load"
    );
  });

  it("a mixed target matches the same mixed result", async () => {
    const report = await board({ "1H": "model-unavailable" }, MIXED);
    expect(sectionTexts(report)).not.toMatch(/older predictor|different predictor/);
  });

  it("a hose-0.4.0 target scored by the GNN is 'a different', not 'an older', predictor", async () => {
    const texts = sectionTexts(await board({}, "hose-0.4.0"));
    expect(texts).toContain("made with a different predictor (hose-0.4.0; now gnn-0.4.0)");
  });
});

describe("older vs different predictor wording", () => {
  it("only hose-0.2.0 (SM1-SM3) targets are older", () => {
    expect(predictorMismatchText("hose-0.4.0", "gnn-0.4.0")).toMatch(/^This puzzle was made with a different predictor \(hose-0.4.0; now gnn-0.4.0\)/);
    expect(predictorMismatchText("gnn-0.4.0", "hose-0.4.0")).toMatch(/^This puzzle was made with a different predictor \(gnn-0.4.0; now hose-0.4.0\)/);
    expect(predictorMismatchText("hose-0.2.0", "gnn-0.4.0")).toMatch(/^This puzzle was made with an older predictor/);
    expect(predictorMismatchText("hose-0.2.0", "hose-0.4.0")).toMatch(/^This puzzle was made with an older predictor/);
    expect(predictorMismatchText(MIXED, "gnn-0.4.0")).toMatch(/a different predictor/);
    expect(predictorMismatchText("gnn-0.4.0", "gnn-0.4.0")).toBeUndefined();
  });
});

describe("starter generation checks actual GNN resonances", () => {
  it("accepts all-GNN and rejects inference failures, load failures and a mixed result", () => {
    expect(() => assertGnnStarter(fakeResult(ETHANOL), ["1H", "13C"], 0)).not.toThrow();
    expect(() =>
      assertGnnStarter(fakeResult(ETHANOL, [], { sources: { "13C": "inference-failed" } }), ["1H", "13C"], 0)
    ).toThrow(/13C peaks came from the HOSE lookup \(inference-failed\)/);
    expect(() =>
      assertGnnStarter(fakeResult(ETHANOL, [], { sources: { "1H": "model-unavailable", "13C": "model-unavailable" } }), ["1H", "13C"], 1)
    ).toThrow(/starter 2/);
    expect(() => assertGnnStarter(fakeResult(ETHANOL, [], { sources: { "1H": "model-declined" } }), ["1H", "13C"], 0)).toThrow(
      /model-declined/
    );
  });
});

describe("a nucleus with no atoms is not called model-declined", () => {
  const WATER: Spectrum[] = [{ nucleus: "1H", peaks: [{ ppm: 4.8, nH: 2 }, { ppm: 1.0, nH: 1 }] }];
  const NO_H: Spectrum[] = [{ nucleus: "13C", peaks: [{ ppm: 96, nC: 1 }] }];
  const nothing = fakeResult([]);
  const domain = { min: 0, max: 100 };

  it("water has no 13C: no-atoms, no declined claim, id stays the chosen predictor's", () => {
    const result = fakeResult(WATER);
    expect(nucleusSource(result, "13C")).toBe("no-atoms");
    expect(nucleusSource(result, "1H")).toBe("gnn");
    const text = predictedFigure(result, "13C", domain).caption ?? "";
    expect(text).toMatch(/no atoms of this nucleus/);
    expect(text).not.toMatch(/declined/);
    expect(predictorIdOf(result, ["1H", "13C"])).toBe("gnn-0.4.0");
    expect(predictionLabel("model", result, ["1H", "13C"])).toBe("Model (gnn-0.4.0)");
  });

  it("a molecule with no hydrogen has no 1H", () => {
    const result = fakeResult(NO_H);
    expect(nucleusSource(result, "1H")).toBe("no-atoms");
    expect(predictedFigure(result, "1H", domain).caption ?? "").not.toMatch(/declined/);
  });

  it("an all-empty board says nothing false in the Prediction row", () => {
    expect(nucleusSource(nothing, "1H")).toBe("no-atoms");
    expect(nucleusSource(nothing, "13C")).toBe("no-atoms");
    const label = predictionLabel("model", nothing, ["1H", "13C"]);
    expect(label).toBe("Model (gnn-0.4.0)");
    expect(label).not.toMatch(/declined/);
    expect(predictorIdOf(nothing)).toBe("gnn-0.4.0");
  });
});

