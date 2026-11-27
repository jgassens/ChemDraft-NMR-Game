/** Turn an NMR prediction into plain spectra (for scoring and for puzzle codes). */
import type { NmrPredictionResult } from "@chemdraft/plugin-nmr-predictor/src/domain/contracts";

import type { Nucleus, Spectrum, SpectrumPeak } from "../domain/spectrum";

export function predictionToSpectra(result: NmrPredictionResult, nuclei: readonly Nucleus[]): Spectrum[] {
  return nuclei.map((nucleus) => ({
    nucleus,
    peaks: result.resonances
      .filter((resonance) => resonance.nucleus === nucleus)
      .map((resonance): SpectrumPeak => {
        const count = resonance.equivalentNuclei ?? resonance.atomRefs.length ?? 1;
        // Keep the predictor's disclosure: a rule-estimated shift stays labelled as one in a target.
        const estimated = resonance.evidence?.method === "rule-estimated" ? { estimated: true } : {};
        // The increment estimate rides along for the comparison dropdown; it is never scored.
        const alternative = resonance.crossCheck ? { alternativePpm: resonance.crossCheck.incrementPpm } : {};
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
