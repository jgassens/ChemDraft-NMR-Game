import { describe, expect, it } from "vitest";

import type { Spectrum, SpectrumPeak } from "../domain/spectrum";
import {
  CODE_TOLERANCES,
  MEASURED_TOLERANCES,
  pairCost,
  scoreNucleus,
  scoreSpectra,
  solveAssignment
} from "../scoring";

const ethanol: SpectrumPeak[] = [
  { ppm: 3.69, nH: 2, multiplicity: "q", jHz: [7.1] },
  { ppm: 1.22, nH: 3, multiplicity: "t", jHz: [7.1] }
];

describe("scoring", () => {
  it("scores identical spectra exactly 100", () => {
    expect(scoreNucleus("1H", ethanol, ethanol, CODE_TOLERANCES["1H"]).score).toBe(100);
    const carbon = [{ ppm: 58.3 }, { ppm: 18.4 }];
    expect(scoreNucleus("13C", carbon, carbon, CODE_TOLERANCES["13C"]).score).toBe(100);
    const both = scoreSpectra(
      [{ nucleus: "1H", peaks: ethanol }, { nucleus: "13C", peaks: carbon }],
      [{ nucleus: "1H", peaks: ethanol }, { nucleus: "13C", peaks: carbon }],
      CODE_TOLERANCES
    );
    expect(both.score).toBe(100);
    expect(both.matchedPeaks).toBe(4);
    expect(both.targetPeaks).toBe(4);
  });

  it.each([
    { kind: "alcohol", ppm: 2, band: 1.5 },
    { kind: "carboxylic-acid", ppm: 11, band: 2 }
  ] as const)("gives $kind broad singlets a penalty-free window of $band ppm", ({ kind, ppm, band }) => {
    const target: SpectrumPeak = { ppm, nH: 1, multiplicity: "br s", exchangeable: true, exchangeableKind: kind };
    const score = (peak: SpectrumPeak) => scoreNucleus("1H", [peak], [target], CODE_TOLERANCES["1H"]);
    expect(score({ ...target, ppm: ppm + band })).toMatchObject({ score: 100, matchedPeaks: 1 });
    expect(score({ ...target, ppm: ppm + band * 1.5 })).toMatchObject({ score: 50, matchedPeaks: 0 });
    expect(score({ ...target, ppm: ppm + band, nH: 2 }).score).toBeLessThan(100);
    expect(score({ ppm, nH: 1, multiplicity: "s" })).toMatchObject({ matchedPeaks: 0, unmatchedTarget: [0] });
    expect(scoreNucleus("1H", [], [target], CODE_TOLERANCES["1H"]).score).toBe(0);
  });

  it("scores a target without exchangeable peaks as it was made, leaving out only the added estimates", () => {
    const addedOh: SpectrumPeak = {
      ppm: 2, nH: 1, multiplicity: "br s", jHz: [], exchangeable: true, exchangeableKind: "alcohol",
      estimate: true, estimated: true
    };
    const predicted = [ethanol[0], addedOh, ethanol[1]];
    const result = scoreNucleus("1H", predicted, ethanol, CODE_TOLERANCES["1H"]);
    expect(result).toMatchObject({
      score: 100, matchedPeaks: 2, unmatchedPredicted: [], unmatchedTarget: [], ignoredPredicted: [1],
      totalWeight: 5
    });
    // Pair indices still refer to the caller's order.
    expect(result.pairs.map(pair => [pair.predictedIndex, pair.targetIndex])).toEqual([[0, 0], [2, 1]]);
    expect(scoreSpectra([{ nucleus: "1H", peaks: predicted }], [{ nucleus: "1H", peaks: ethanol }], CODE_TOLERANCES).score)
      .toBe(100);

    // A target that has exchangeable peaks still scores the estimate.
    const withOh = [ethanol[0], addedOh, ethanol[1]];
    const current = scoreNucleus("1H", predicted, withOh, CODE_TOLERANCES["1H"]);
    expect(current).toMatchObject({ score: 100, matchedPeaks: 3 });
    expect(current.ignoredPredicted).toBeUndefined();
    expect(scoreNucleus("1H", [ethanol[0], ethanol[1]], withOh, CODE_TOLERANCES["1H"]).score).toBeLessThan(100);

    // A predictor-provided OH shift (not the game's estimate) is scored as an ordinary peak.
    const modelOh: SpectrumPeak = { ppm: 2.61, nH: 1, multiplicity: "br s", jHz: [], exchangeable: true };
    const oldTarget: SpectrumPeak[] = [...ethanol, { ppm: 2.61, nH: 1, multiplicity: "br s" }];
    expect(scoreNucleus("1H", [...ethanol, modelOh], oldTarget, CODE_TOLERANCES["1H"]))
      .toMatchObject({ score: 100, matchedPeaks: 3 });
  });

  it("does not depend on peak order", () => {
    const target: SpectrumPeak[] = [
      { ppm: 7.26, nH: 5, multiplicity: "m" },
      { ppm: 2.35, nH: 3, multiplicity: "s" },
      { ppm: 1.2, nH: 2, multiplicity: "t" }
    ];
    const predicted: SpectrumPeak[] = [
      { ppm: 2.3, nH: 3, multiplicity: "s" },
      { ppm: 7.1, nH: 5, multiplicity: "m" },
      { ppm: 1.4, nH: 2, multiplicity: "q" }
    ];
    const reference = scoreNucleus("1H", predicted, target, MEASURED_TOLERANCES["1H"]);
    const permutations = [
      [0, 1, 2],
      [2, 1, 0],
      [1, 0, 2],
      [1, 2, 0]
    ];
    for (const order of permutations) {
      const shuffledPredicted = order.map((i) => predicted[i]);
      const shuffledTarget = [...order].reverse().map((i) => target[i]);
      const result = scoreNucleus("1H", shuffledPredicted, shuffledTarget, MEASURED_TOLERANCES["1H"]);
      expect(result.score).toBe(reference.score);
      expect(result.totalCost).toBeCloseTo(reference.totalCost, 12);
    }
    expect(scoreNucleus("1H", [...ethanol].reverse(), ethanol, CODE_TOLERANCES["1H"]).score).toBe(100);
  });

  it("lowers the score by the missing peak's weight over the larger side", () => {
    const target = [...ethanol, { ppm: 2.61, nH: 1, multiplicity: "s" }];
    // cost 1 (one 1H singlet missing) over 6 protons
    const result = scoreNucleus("1H", ethanol, target, CODE_TOLERANCES["1H"]);
    expect(result.totalCost).toBeCloseTo(1, 12);
    expect(result.totalWeight).toBe(6);
    expect(result.score).toBe(Math.round(100 * (1 - 1 / 6)));
    expect(result.unmatchedTarget).toEqual([2]);
    expect(result.matchedPeaks).toBe(2);
  });

  it("lowers the score by an extra peak's weight over the larger side", () => {
    const predicted = [...ethanol, { ppm: 7.26, nH: 5, multiplicity: "m" }];
    // cost 5 (five extra protons) over max(10, 5) = 10
    const result = scoreNucleus("1H", predicted, ethanol, CODE_TOLERANCES["1H"]);
    expect(result.totalCost).toBeCloseTo(5, 12);
    expect(result.score).toBe(50);
    expect(result.unmatchedPredicted).toEqual([2]);
  });

  it("caps the shift penalty at the tolerance and counts the edge as matched", () => {
    const target = [{ ppm: 1.0, nH: 3, multiplicity: "s" }];
    const half = scoreNucleus("1H", [{ ppm: 1.025, nH: 3, multiplicity: "s" }], target, 0.05);
    expect(half.score).toBe(50);
    expect(half.matchedPeaks).toBe(1);

    const edge = scoreNucleus("1H", [{ ppm: 1.05, nH: 3, multiplicity: "s" }], target, 0.05);
    expect(edge.score).toBe(0);
    expect(edge.matchedPeaks).toBe(1);

    const beyond = scoreNucleus("1H", [{ ppm: 1.06, nH: 3, multiplicity: "s" }], target, 0.05);
    expect(beyond.score).toBe(0);
    expect(beyond.matchedPeaks).toBe(0);
    expect(beyond.totalCost).toBeCloseTo(edge.totalCost, 12);

    // The measured tolerance is wider: the same 0.06 ppm error costs 0.2.
    const measured = scoreNucleus("1H", [{ ppm: 1.06, nH: 3, multiplicity: "s" }], target, MEASURED_TOLERANCES["1H"]);
    expect(measured.score).toBe(80);
  });

  it("weights nuclei by their number of target peaks", () => {
    const protons = [
      { ppm: 3.69, nH: 2, multiplicity: "q" },
      { ppm: 1.22, nH: 3, multiplicity: "t" }
    ];
    const carbons = [{ ppm: 170 }, { ppm: 60 }, { ppm: 14 }];
    const result = scoreSpectra(
      [{ nucleus: "1H", peaks: protons }],
      [{ nucleus: "1H", peaks: protons }, { nucleus: "13C", peaks: carbons }],
      CODE_TOLERANCES
    );
    expect(result.nuclei.map((nucleus) => nucleus.score)).toEqual([100, 0]);
    // (100 · 2 + 0 · 3) / 5
    expect(result.score).toBe(40);
  });

  it("scores equivalent protons of a symmetric molecule by their count", () => {
    // Diethyl ether: two equivalent ethyl groups, 4H quartet + 6H triplet.
    const ether = [
      { ppm: 3.48, nH: 4, multiplicity: "q" },
      { ppm: 1.21, nH: 6, multiplicity: "t" }
    ];
    expect(scoreNucleus("1H", ether, ether, CODE_TOLERANCES["1H"]).score).toBe(100);
    // Only one ethyl's worth of protons at the right shifts: nH mismatch 0.25·2/4 and 0.25·3/6,
    // weighted by the pair mean weights 3 and 4.5 → 0.375 + 0.5625 = 0.9375 over 10.
    const half = [
      { ppm: 3.48, nH: 2, multiplicity: "q" },
      { ppm: 1.21, nH: 3, multiplicity: "t" }
    ];
    const result = scoreNucleus("1H", half, ether, CODE_TOLERANCES["1H"]);
    expect(result.totalCost).toBeCloseTo(0.9375, 12);
    expect(result.score).toBe(91);
    expect(result.matchedPeaks).toBe(2);
  });

  it("charges multiplicity mismatches but not unresolved multiplets", () => {
    expect(pairCost("1H", { ppm: 1, nH: 3, multiplicity: "q" }, { ppm: 1, nH: 3, multiplicity: "t" }, 0.05)).toBe(0.25);
    expect(pairCost("1H", { ppm: 1, nH: 3, multiplicity: "m" }, { ppm: 1, nH: 3, multiplicity: "t" }, 0.05)).toBe(0);
    expect(pairCost("13C", { ppm: 10 }, { ppm: 10.5 }, 1)).toBe(0.5);
  });

  it("finds the optimal assignment where a greedy pairing would not", () => {
    // Row-by-row greedy takes column 0 for row 0 and pays 1 + 100; the optimum pays 2 + 1.
    expect(solveAssignment([
      [1, 2],
      [1, 100]
    ])).toEqual([1, 0]);
    // Random instances against brute force.
    let seed = 7;
    const random = () => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed / 2147483648;
    };
    const permutations = (n: number): number[][] =>
      n === 0 ? [[]] : permutations(n - 1).flatMap((p) => Array.from({ length: n }, (_, i) => [...p.slice(0, i), n - 1, ...p.slice(i)]));
    for (let trial = 0; trial < 40; trial += 1) {
      const n = 1 + Math.floor(random() * 5);
      const matrix = Array.from({ length: n }, () => Array.from({ length: n }, () => Math.round(random() * 100) / 10));
      const best = Math.min(...permutations(n).map((p) => p.reduce((sum, column, row) => sum + matrix[row][column], 0)));
      const assignment = solveAssignment(matrix);
      expect(new Set(assignment).size).toBe(n);
      expect(assignment.reduce((sum, column, row) => sum + matrix[row][column], 0)).toBeCloseTo(best, 9);
    }
  });

  it("clamps to 0 when nothing is predicted", () => {
    expect(scoreNucleus("1H", [], ethanol, CODE_TOLERANCES["1H"]).score).toBe(0);
  });
});

describe("scoring edge cases", () => {
  it("scores two empty spectra lists 100", () => {
    expect(scoreSpectra([], [], CODE_TOLERANCES).score).toBe(100);
    expect(scoreSpectra([{ nucleus: "1H", peaks: [] }], [{ nucleus: "1H", peaks: [] }], CODE_TOLERANCES).score).toBe(100);
  });

  it("gives a nucleus with no target peaks weight 0", () => {
    const carbon = [{ ppm: 58.3 }, { ppm: 18.4 }];
    const result = scoreSpectra(
      [{ nucleus: "1H", peaks: ethanol }, { nucleus: "13C", peaks: carbon }],
      [{ nucleus: "1H", peaks: [] }, { nucleus: "13C", peaks: carbon }],
      CODE_TOLERANCES
    );
    // The empty ¹H target (scored 0 against five predicted protons) does not pull the score down.
    expect(result.score).toBe(100);
  });

  it("with every weight 0 scores 0 when anything was predicted", () => {
    expect(scoreSpectra([{ nucleus: "1H", peaks: ethanol }], [{ nucleus: "1H", peaks: [] }], CODE_TOLERANCES).score).toBe(0);
    expect(scoreSpectra([{ nucleus: "1H", peaks: ethanol }], [], CODE_TOLERANCES).score).toBe(0);
  });

  it("does not run the assignment for an oversized predicted side", () => {
    const predicted = Array.from({ length: 1000 }, (_, index) => ({ ppm: index / 100, nH: 1 }));
    const started = Date.now();
    const result = scoreNucleus("1H", predicted, ethanol, CODE_TOLERANCES["1H"]);
    expect(Date.now() - started).toBeLessThan(1000);
    expect(result.tooManyPeaks).toBe(true);
    expect(result.score).toBe(0);
    expect(result.unmatchedTarget).toEqual([0, 1]);
  });
});
