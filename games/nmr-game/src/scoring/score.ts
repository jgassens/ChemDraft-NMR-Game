/**
 * Spectrum Match scoring: a GAME score of how closely one peak list matches another. It is not a
 * confidence, a probability, or a statement about whether a structure is correct.
 *
 * Method (pure functions; no plugin API imports):
 *  1. Each spectrum becomes a list of peaks with weights: nH for ¹H (1 if unknown), 1 for ¹³C.
 *  2. The optimal one-to-one assignment between predicted and target peaks is found exactly (Hungarian
 *     algorithm over a square matrix padded with "unmatched" slots), minimising the total cost.
 *  3. A matched pair costs  min(|Δppm| / tolerance, 1)
 *                         + 0.25 if both multiplicities are known, first-order and different
 *                         + 0.25 · |ΔnH| / max(nH)            (¹H only)
 *     times the mean weight of the two peaks. An unmatched peak costs its own weight.
 *     Exchangeable ¹H peaks pair only with other exchangeable peaks. Their shift error has no
 *     cost inside 1.5 ppm (2 ppm for COOH) and grows linearly beyond that band, capped at 1.
 *     Only the shift outside the band and the proton-count difference cost points for the pair.
 *     When the ¹H target has no exchangeable peaks (every code made before the game added them, and
 *     measured lists that omit them), the prediction is scored as those targets were made: the
 *     game's rule-estimated exchangeable peaks are left out of the assignment and the weights (listed
 *     in `ignoredPredicted`), and a predictor-provided exchangeable peak is scored as an ordinary peak.
 *  4. Score = round(100 · (1 − total cost / total weight of the larger side)), clamped to 0–100.
 *  5. Several nuclei: mean of the per-nucleus scores weighted by the number of target peaks (a nucleus
 *     with no target peaks has weight 0). If every weight is 0, the score is 100 when nothing was
 *     predicted and 0 otherwise.
 *
 * Identical spectra (including two empty ones) score exactly 100. The assignment is O((n+m)³), so a
 * side with more than MAX_SCORED_PEAKS peaks is not assigned at all: every peak counts as unmatched.
 */
import type { Nucleus, SpectrumPeak, Spectrum } from "../domain/spectrum";
import { solveAssignment } from "./assignment";

export type Tolerances = Readonly<Record<Nucleus, number>>;

/** Tolerances for targets made from a puzzle code (predictor vs predictor). */
export const CODE_TOLERANCES: Tolerances = { "1H": 0.05, "13C": 1.0 };
/** Tolerances for measured targets (predictor vs experiment). */
export const MEASURED_TOLERANCES: Tolerances = { "1H": 0.3, "13C": 5 };

export const MULTIPLICITY_MISMATCH_COST = 0.25;
export const PROTON_COUNT_MISMATCH_COST = 0.25;

/**
 * Most peaks per side that go through the assignment. Targets are capped at 200 per nucleus when
 * loaded; this also bounds the predicted side (a very large drawing) and any target restored from
 * storage written by an older version.
 */
export const MAX_SCORED_PEAKS = 300;

/** Tolerance comparisons allow for decimal rounding of the inputs. */
const EPSILON = 1e-9;

function exchangeableTolerance(nucleus: Nucleus, predicted: SpectrumPeak, target: SpectrumPeak): number | undefined {
  if (nucleus !== "1H" || !predicted.exchangeable || !target.exchangeable) return undefined;
  return target.exchangeableKind === "carboxylic-acid" || predicted.exchangeableKind === "carboxylic-acid" ? 2 : 1.5;
}

function exchangeabilityMismatch(nucleus: Nucleus, predicted: SpectrumPeak, target: SpectrumPeak): boolean {
  return nucleus === "1H" && Boolean(predicted.exchangeable) !== Boolean(target.exchangeable);
}

export interface PeakPair {
  predictedIndex: number;
  targetIndex: number;
  deltaPpm: number;
  /** Unweighted pair cost. */
  cost: number;
  /** |Δppm| ≤ tolerance. */
  withinTolerance: boolean;
}

export interface NucleusScore {
  nucleus: Nucleus;
  /** 0–100, rounded. */
  score: number;
  /** Unrounded score before clamping and rounding (for weighting). */
  rawScore: number;
  totalCost: number;
  /** Total weight of the larger side (the denominator). */
  totalWeight: number;
  pairs: PeakPair[];
  unmatchedPredicted: number[];
  unmatchedTarget: number[];
  /** Target peaks whose assigned predicted peak lies within tolerance. */
  matchedPeaks: number;
  targetPeaks: number;
  /** A side had more than MAX_SCORED_PEAKS peaks, so no assignment was attempted. */
  tooManyPeaks?: boolean;
  /**
   * Predicted peaks left out of scoring entirely: the game's rule-estimated exchangeable ¹H peaks when
   * the target has no exchangeable peaks. They are neither paired nor counted as unmatched.
   */
  ignoredPredicted?: number[];
}

export interface SpectraScore {
  score: number;
  nuclei: NucleusScore[];
  matchedPeaks: number;
  targetPeaks: number;
}

export function peakWeight(nucleus: Nucleus, peak: SpectrumPeak): number {
  if (nucleus === "13C") return 1;
  return peak.nH !== undefined && peak.nH > 0 ? peak.nH : 1;
}

function normalizedMultiplicity(label: string | undefined): string | undefined {
  if (label === undefined) return undefined;
  const text = label.trim().toLowerCase();
  // "m" (or anything empty) says "not first order / not resolved": nothing to compare.
  if (text.length === 0 || text === "m") return undefined;
  return text;
}

/** Unweighted cost of pairing a predicted and a target peak. */
export function pairCost(nucleus: Nucleus, predicted: SpectrumPeak, target: SpectrumPeak, tolerance: number): number {
  if (exchangeabilityMismatch(nucleus, predicted, target)) return 2; // Equivalent to leaving both unmatched.
  const delta = Math.abs(predicted.ppm - target.ppm);
  const exchangeTolerance = exchangeableTolerance(nucleus, predicted, target);
  let cost = exchangeTolerance === undefined
    ? Math.min(delta / tolerance, 1)
    : Math.min(Math.max(0, delta - exchangeTolerance - EPSILON) / exchangeTolerance, 1);
  if (nucleus === "1H") {
    const a = normalizedMultiplicity(predicted.multiplicity);
    const b = normalizedMultiplicity(target.multiplicity);
    if (exchangeTolerance === undefined && a !== undefined && b !== undefined && a !== b) cost += MULTIPLICITY_MISMATCH_COST;
    if (predicted.nH !== undefined && target.nH !== undefined) {
      const largest = Math.max(predicted.nH, target.nH);
      if (largest > 0) cost += (PROTON_COUNT_MISMATCH_COST * Math.abs(predicted.nH - target.nH)) / largest;
    }
  }
  return cost;
}

/** The game added this peak from its exchangeable-proton table; the predictor itself did not predict it. */
function isAddedExchangeableEstimate(peak: SpectrumPeak): boolean {
  return Boolean(peak.exchangeable && peak.estimate);
}

function withoutExchangeability(peak: SpectrumPeak): SpectrumPeak {
  const { exchangeable: _exchangeable, exchangeableKind: _kind, estimate: _estimate, note: _note, ...rest } = peak;
  return rest;
}

export function scoreNucleus(
  nucleus: Nucleus,
  predicted: readonly SpectrumPeak[],
  target: readonly SpectrumPeak[],
  tolerance: number
): NucleusScore {
  if (!(tolerance > 0)) throw new Error("tolerance must be positive");
  if (nucleus === "1H" && predicted.some(peak => peak.exchangeable) && !target.some(peak => peak.exchangeable)) {
    // Score against a target without exchangeable peaks exactly as before the game added them. Indices
    // in the result still refer to the caller's `predicted` order.
    const kept: number[] = [];
    const ignored: number[] = [];
    predicted.forEach((peak, index) => (isAddedExchangeableEstimate(peak) ? ignored : kept).push(index));
    const inner = scoreNucleus(nucleus, kept.map(index => withoutExchangeability(predicted[index])), target, tolerance);
    return {
      ...inner,
      pairs: inner.pairs.map(pair => ({ ...pair, predictedIndex: kept[pair.predictedIndex] })),
      unmatchedPredicted: inner.unmatchedPredicted.map(index => kept[index]),
      ...(ignored.length > 0 ? { ignoredPredicted: ignored } : {})
    };
  }
  const n = predicted.length;
  const m = target.length;
  const wp = predicted.map((peak) => peakWeight(nucleus, peak));
  const wt = target.map((peak) => peakWeight(nucleus, peak));
  const sumP = wp.reduce((a, b) => a + b, 0);
  const sumT = wt.reduce((a, b) => a + b, 0);
  const totalWeight = Math.max(sumP, sumT);

  if (n > MAX_SCORED_PEAKS || m > MAX_SCORED_PEAKS) {
    const totalCost = sumP + sumT;
    const rawScore = totalWeight > 0 ? 100 * (1 - totalCost / totalWeight) : 100;
    return {
      nucleus,
      score: clampScore(rawScore),
      rawScore,
      totalCost,
      totalWeight,
      pairs: [],
      unmatchedPredicted: predicted.map((_, index) => index),
      unmatchedTarget: target.map((_, index) => index),
      matchedPeaks: 0,
      targetPeaks: m,
      tooManyPeaks: true
    };
  }

  // Square matrix of size n + m: rows = predicted peaks then m "unmatched target" slots,
  // columns = target peaks then n "unmatched predicted" slots.
  const size = n + m;
  const big = 1e9;
  const matrix: number[][] = [];
  for (let i = 0; i < size; i += 1) {
    const row = new Array<number>(size).fill(0);
    for (let j = 0; j < size; j += 1) {
      if (i < n && j < m) {
        row[j] = exchangeabilityMismatch(nucleus, predicted[i], target[j])
          ? big
          : pairCost(nucleus, predicted[i], target[j], tolerance) * ((wp[i] + wt[j]) / 2);
      } else if (i < n && j >= m) {
        row[j] = j - m === i ? wp[i] : big; // predicted i left unmatched
      } else if (i >= n && j < m) {
        row[j] = i - n === j ? wt[j] : big; // target j left unmatched
      } else {
        row[j] = 0;
      }
    }
    matrix.push(row);
  }

  const assignment = solveAssignment(matrix);
  const pairs: PeakPair[] = [];
  const unmatchedPredicted: number[] = [];
  const unmatchedTarget: number[] = [];
  let totalCost = 0;
  for (let i = 0; i < n; i += 1) {
    const j = assignment[i];
    if (j < m) {
      const cost = pairCost(nucleus, predicted[i], target[j], tolerance);
      const deltaPpm = predicted[i].ppm - target[j].ppm;
      const matchTolerance = exchangeableTolerance(nucleus, predicted[i], target[j]) ?? tolerance;
      pairs.push({
        predictedIndex: i,
        targetIndex: j,
        deltaPpm,
        cost,
        withinTolerance: Math.abs(deltaPpm) <= matchTolerance + EPSILON
      });
      totalCost += cost * ((wp[i] + wt[j]) / 2);
    } else {
      unmatchedPredicted.push(i);
      totalCost += wp[i];
    }
  }
  const matchedTargets = new Set(pairs.map((pair) => pair.targetIndex));
  for (let j = 0; j < m; j += 1) {
    if (!matchedTargets.has(j)) {
      unmatchedTarget.push(j);
      totalCost += wt[j];
    }
  }

  const rawScore = totalWeight > 0 ? 100 * (1 - totalCost / totalWeight) : 100;
  return {
    nucleus,
    score: clampScore(rawScore),
    rawScore,
    totalCost,
    totalWeight,
    pairs,
    unmatchedPredicted,
    unmatchedTarget,
    matchedPeaks: pairs.filter((pair) => pair.withinTolerance).length,
    targetPeaks: m
  };
}

function clampScore(raw: number): number {
  // Round away floating-point dust first so an exact match is exactly 100.
  const rounded = Math.round(Math.round(raw * 1e6) / 1e6);
  return Math.min(100, Math.max(0, rounded));
}

/**
 * Score every target nucleus. A nucleus missing from `predicted` counts as an empty prediction.
 * The overall score is the mean of per-nucleus scores weighted by each nucleus's target peak count.
 */
export function scoreSpectra(
  predicted: readonly Spectrum[],
  target: readonly Spectrum[],
  tolerances: Tolerances
): SpectraScore {
  const nuclei = target.map((spectrum) =>
    scoreNucleus(
      spectrum.nucleus,
      predicted.find((candidate) => candidate.nucleus === spectrum.nucleus)?.peaks ?? [],
      spectrum.peaks,
      tolerances[spectrum.nucleus]
    )
  );
  let weighted = 0;
  let weights = 0;
  for (const nucleus of nuclei) {
    const weight = nucleus.targetPeaks;
    weighted += Math.min(100, Math.max(0, nucleus.rawScore)) * weight;
    weights += weight;
  }
  // No target peaks anywhere: a match only if nothing was predicted either.
  const nothingPredicted = predicted.every((spectrum) => spectrum.peaks.length === 0);
  return {
    score: weights > 0 ? clampScore(weighted / weights) : nothingPredicted ? 100 : 0,
    nuclei,
    matchedPeaks: nuclei.reduce((sum, nucleus) => sum + nucleus.matchedPeaks, 0),
    targetPeaks: nuclei.reduce((sum, nucleus) => sum + nucleus.targetPeaks, 0)
  };
}
