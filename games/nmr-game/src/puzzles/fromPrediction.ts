/** Turn an NMR prediction into plain spectra (for scoring and for puzzle codes). */
import type { NmrPredictionResult, NmrResonance } from "@chemdraft/plugin-nmr-predictor/src/domain/contracts";

import type { Nucleus, Spectrum, SpectrumPeak } from "../domain/spectrum";

/**
 * A rule estimate (no database match): only HOSE fallback values can be one, never a GNN prediction.
 * Mirrors the predictor's own `isRuleEstimated`.
 */
export function isRuleEstimatedResonance(resonance: NmrResonance): boolean {
  return resonance.source === "rule-estimate" || resonance.evidence?.method === "rule-estimated";
}

/**
 * The comparison value shown next to the primary (GNN) shift: the HOSE lookup value for the same atoms,
 * when the predictor found one. HOSE fallback peaks have none.
 */
export function comparisonPpm(resonance: NmrResonance): number | undefined {
  return resonance.reference?.deltaPpm;
}

export function predictionToSpectra(result: NmrPredictionResult, nuclei: readonly Nucleus[]): Spectrum[] {
  return nuclei.map((nucleus) => ({
    nucleus,
    peaks: result.resonances
      .filter((resonance) => resonance.nucleus === nucleus)
      .map((resonance): SpectrumPeak => {
        const count = resonance.equivalentNuclei ?? resonance.atomRefs.length ?? 1;
        // Keep the predictor's disclosure: a rule-estimated shift stays labelled as one in a target.
        const estimated = isRuleEstimatedResonance(resonance) ? { estimated: true } : {};
        // The HOSE lookup value rides along for the comparison dropdown; it is never scored.
        const reference = comparisonPpm(resonance);
        const alternative = reference !== undefined ? { alternativePpm: reference } : {};
        if (nucleus === "13C") return { ppm: resonance.deltaPpm, nC: Math.max(1, count), ...estimated, ...alternative };
        return {
          ppm: resonance.deltaPpm,
          nH: Math.max(1, count),
          multiplicity: resonance.multiplet?.label ?? "m",
          jHz: (resonance.multiplet?.couplings ?? []).map((coupling) => coupling.jHz),
          ...estimated,
          ...alternative
        };
      })
      .sort((a, b) => b.ppm - a.ppm)
  }));
}
