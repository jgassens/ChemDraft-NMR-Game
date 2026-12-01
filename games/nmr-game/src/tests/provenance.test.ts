import { describe, expect, it } from "vitest";

import {
  combinePredictorIds,
  isModelResonance,
  LOOKUP_BACKEND_ID,
  nucleusSource,
  predictorForNucleus,
  predictorIdOf,
  restrictPredictorId
} from "../application/predictor";
import type { Spectrum } from "../domain/spectrum";
import { decodePuzzleCode, encodePuzzleCode } from "../puzzles/code";
import { assertGnnStarter } from "../../scripts/generate-starter-puzzles";

import { withDiastereotopicSplit } from "../application/diastereotopicSplit";
import { fakeResult } from "./fakePrediction";

const ETHANOL: Spectrum[] = [
  { nucleus: "1H", peaks: [{ ppm: 3.69, nH: 2, multiplicity: "q", jHz: [7.1] }, { ppm: 1.22, nH: 3, multiplicity: "t", jHz: [7.1] }] },
  { nucleus: "13C", peaks: [{ ppm: 58.3, nC: 1 }, { ppm: 18.4, nC: 1, alternativePpm: 18.9 }] }
];

const MIXED = "h.hose-0.4.0.c.gnn-0.4.0";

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
  });

  it("inference failed: HOSE shifts for that nucleus are never stamped gnn-0.4.0", () => {
    const both = fakeResult(ETHANOL, [], { sources: { "1H": "inference-failed", "13C": "inference-failed" } });
    expect(nucleusSource(both, "1H")).toBe("inference-failed");
    expect(predictorIdOf(both)).toBe("hose-0.4.0");

    const carbonOnly = fakeResult(ETHANOL, [], { sources: { "13C": "inference-failed" } });
    expect(predictorIdOf(carbonOnly)).toBe("h.gnn-0.4.0.c.hose-0.4.0");
  });

  it("all GNN uses the gnn-0.4.0 ID", () => {
    const result = fakeResult(ETHANOL);
    expect(predictorIdOf(result)).toBe("gnn-0.4.0");
  });

  it("all HOSE after a model failure uses the hose-0.4.0 ID", () => {
    const result = fakeResult(ETHANOL, [], { sources: { "1H": "model-unavailable", "13C": "model-unavailable" } });
    expect(predictorIdOf(result)).toBe("hose-0.4.0");
  });

  it("the lookup tables the student chose use the hose-0.4.0 ID", () => {
    const result = { ...fakeResult(ETHANOL, [], { sources: { "1H": "model-declined", "13C": "model-declined" } }), backend: { id: LOOKUP_BACKEND_ID, version: "0", method: "hose" } };
    expect(nucleusSource(result, "1H")).toBe("lookup");
    expect(predictorIdOf(result)).toBe("hose-0.4.0");
  });

  it("a nucleus whose every atom the running GNN declined stays gnn-0.4.0 and says so", () => {
    const result = fakeResult(ETHANOL, [], { sources: { "13C": "model-declined" } });
    expect(nucleusSource(result, "13C")).toBe("model-declined");
    expect(predictorIdOf(result)).toBe("gnn-0.4.0");
  });

  it("combines ids only when they differ", () => {
    expect(combinePredictorIds([["1H", "gnn-0.4.0"], ["13C", "gnn-0.4.0"]])).toBe("gnn-0.4.0");
    expect(combinePredictorIds([["13C", "gnn-0.4.0"], ["1H", "hose-0.4.0"]])).toBe(MIXED);
  });
});

describe("a mixed predictor id in a puzzle code", () => {
  it("encodes and decodes as SM4, and preserves the HOSE comparison shift", async () => {
    const code = await encodePuzzleCode({ predictor: MIXED, spectra: ETHANOL, salt: "s", hashes: {} });
    expect(code.startsWith("SM4.")).toBe(true);
    const puzzle = await decodePuzzleCode(code);
    expect(puzzle.predictor).toBe(MIXED);
    expect(puzzle.spectra[1].peaks[1].alternativePpm).toBe(18.9);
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

describe("split-only GNN results", () => {
  it("count as GNN-sourced and pass the starter check, halves staying rule estimates", () => {
    const fake = fakeResult([{ nucleus: "1H", peaks: [{ ppm: 9, nH: 1 }, { ppm: 1.42, nH: 2, multiplicity: "quint", jHz: [7] }] }]);
    const model = fake.resonances[1];
    const butanol = { format: "smiles", value: "CCC(C)O" } as const;
    const result = withDiastereotopicSplit(
      { ...fake, resonances: [{ ...model, atomRefs: [{ sourceAtomIndex: 1, element: "H", equivalentCount: 2 }] }] },
      butanol
    );
    expect(result.resonances.some(isModelResonance)).toBe(false);
    expect(result.resonances.length).toBe(2);
    expect(nucleusSource(result, "1H")).toBe("gnn");
    expect(() => assertGnnStarter(result, ["1H"], 0)).not.toThrow();
  });
});

describe("nuclei without resonances", () => {
  it("keeps the chosen predictor ID when there are no atoms for the requested nucleus", () => {
    const water = fakeResult([{ nucleus: "1H", peaks: [{ ppm: 4.8 }, { ppm: 1 }] }]);
    expect(nucleusSource(water, "13C")).toBe("no-atoms");
    expect(nucleusSource(water, "1H")).toBe("gnn");
    expect(predictorIdOf(water)).toBe("gnn-0.4.0");

    const noHydrogen = fakeResult([{ nucleus: "13C", peaks: [{ ppm: 96 }] }]);
    expect(nucleusSource(noHydrogen, "1H")).toBe("no-atoms");
    const nothing = fakeResult([]);
    expect(nucleusSource(nothing, "1H")).toBe("no-atoms");
    expect(nucleusSource(nothing, "13C")).toBe("no-atoms");
    expect(predictorIdOf(nothing)).toBe("gnn-0.4.0");
  });
});
