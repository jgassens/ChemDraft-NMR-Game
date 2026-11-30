import { describe, expect, it } from "vitest";

import type { Puzzle } from "../domain/puzzle";
import type { Spectrum, SpectrumPeak } from "../domain/spectrum";
import { composeBoard } from "../report/board";
import {
  CODE_TOLERANCES,
  MAX_SCORED_PEAKS,
  MEASURED_TOLERANCES,
  pairCost,
  scoreNucleus,
  scoreSpectra,
  solveAssignment
} from "../scoring";
import { fakeResult, keyValue, sectionTexts } from "./harness";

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

describe("board with an oversized prediction", () => {
  it("explains why the score is 0 when a nucleus has too many peaks", () => {
    const target: Spectrum[] = [{ nucleus: "1H", peaks: [{ ppm: 1.2, nH: 3 }] }];
    const predicted: Spectrum[] = [
      { nucleus: "1H", peaks: Array.from({ length: MAX_SCORED_PEAKS + 1 }, (_, index) => ({ ppm: index / 50, nH: 1 })) }
    ];
    const score = scoreSpectra(predicted, target, CODE_TOLERANCES);
    expect(score.nuclei[0].tooManyPeaks).toBe(true);
    const puzzle: Puzzle = { kind: "code", spectra: target } as Puzzle;
    const report = composeBoard({ puzzle, status: "scored", prediction: fakeResult(predicted), score, moves: 1, hintShown: false });
    expect(keyValue(report, "Score (0–100)")).toBe("0");
    const text = sectionTexts(report);
    expect(text).toContain("Too many peaks to score");
    expect(text).toContain(`more than ${MAX_SCORED_PEAKS} peaks`);
  });

  it("adds no too-many-peaks note to an ordinary score", () => {
    const target: Spectrum[] = [{ nucleus: "1H", peaks: [{ ppm: 1.2, nH: 3 }] }];
    const score = scoreSpectra(target, target, CODE_TOLERANCES);
    const puzzle: Puzzle = { kind: "code", spectra: target } as Puzzle;
    const report = composeBoard({ puzzle, status: "scored", prediction: fakeResult(target), score, moves: 1, hintShown: false });
    expect(sectionTexts(report)).not.toContain("Too many peaks");
  });
});

describe("board score explanation", () => {
  it("says the score always uses the primary shifts, for code and measured targets", () => {
    const target: Spectrum[] = [{ nucleus: "1H", peaks: [{ ppm: 1.2, nH: 3 }] }];
    const score = scoreSpectra(target, target, CODE_TOLERANCES);
    for (const kind of ["code", "measured"]) {
      const puzzle = { kind, spectra: target } as Puzzle;
      const report = composeBoard({ puzzle, status: "scored", prediction: fakeResult(target), score, moves: 1, hintShown: false });
      expect(sectionTexts(report), kind).toContain("The score always uses the primary shifts (the GNN's, or the lookup's when the lookup tables predict)");
    }
  });
});
