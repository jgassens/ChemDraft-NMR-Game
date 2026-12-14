/**
 * The ChemDraft predictor's ¹³C peaks as the multiplets the spectrum renderer draws (the ¹H | ¹³C toggle,
 * nucleus.ts). A ¹³C spectrum here is proton-decoupled: every peak is a singlet, one line at the predicted
 * shift whose height is the number of equivalent carbons (the predictor's `equivalentNuclei`). The shifts,
 * counts and provenance (GNN, HOSE, rule estimate) are the predictor's, labelled as it labels them; nothing
 * here predicts anything, and a peak the predictor did not give is never drawn.
 */
import { resonanceToPeak, type Nucleus, type SpectrumPeak } from "@nmr-game/core";
import type { NmrPredictionResult } from "@nmr-game/core/predictor";
import { peakSource, predictionToMultiplets, type MarkMultiplet, type PeakSource } from "./multiplets";

/** A ¹³C peak as one decoupled singlet line of height nC. */
export function carbonPeakToMultiplet(peak: SpectrumPeak, source: PeakSource, atoms: number[] = []): MarkMultiplet {
  const count = Math.max(1, peak.nC ?? 1);
  return {
    nucleus: "13C",
    shift: peak.ppm,
    integration: count,
    multiplicity: "s",
    jCouplings: [],
    isExchangeable: false,
    isDiastereotopic: false,
    isEstimate: peak.estimated === true || peak.estimate === true || source === "rule",
    source,
    atoms,
    sticks: [{ ppm: peak.ppm, intensity: count }]
  };
}

/** Graph atom indices of a resonance's atom refs, through the request's atom ids (as multiplets.ts maps them). */
function graphAtoms(refs: readonly { sourceAtomIndex: number }[], atomIds: readonly (string | null)[]): number[] {
  return [...new Set(refs.flatMap(ref => {
    const id = atomIds[ref.sourceAtomIndex];
    const index = id == null ? NaN : Number(id);
    return Number.isInteger(index) ? [index] : [];
  }))];
}

/** The ¹³C singlets of a prediction, downfield first. */
export function predictionToCarbonMultiplets(result: NmrPredictionResult, atomIds: readonly (string | null)[] = []): MarkMultiplet[] {
  return result.resonances
    .filter(resonance => resonance.nucleus === "13C")
    .map(resonance => carbonPeakToMultiplet(resonanceToPeak(resonance), peakSource(resonance), graphAtoms(resonance.atomRefs, atomIds)))
    .sort((a, b) => b.shift - a.shift);
}

/** The multiplets of `nucleus` in a prediction: ¹H exactly as before (multiplets.ts), or the ¹³C singlets. */
export function predictionToNucleusMultiplets(
  result: NmrPredictionResult, atomIds: readonly (string | null)[], nucleus: Nucleus
): MarkMultiplet[] {
  return nucleus === "13C" ? predictionToCarbonMultiplets(result, atomIds) : predictionToMultiplets(result, atomIds);
}
