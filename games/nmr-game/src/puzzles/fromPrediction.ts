/** Turn an NMR prediction into plain spectra (for scoring and for puzzle codes). */
import type { NmrPredictionResult, NmrResonance } from "@chemdraft/plugin-nmr-predictor/src/domain/contracts";

import { diastereotopicMeanPpm, isDiastereotopicSplitResonance } from "../application/diastereotopicSplit";
import { exchangeableResonanceKind, isExchangeableResonance } from "../application/exchangeableProtons";
import {
  DIASTEREOTOPIC_SPLIT_NOTE, EXCHANGEABLE_PROTON_NOTE, MULTIPLET_LABEL, usableMultipletPartners,
  type Nucleus, type Spectrum, type SpectrumPeak
} from "../domain/spectrum";

/**
 * A rule estimate from the HOSE fallback or the game's exchangeable-proton table.
 * Uses the same provenance as the predictor's own `isRuleEstimated`.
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
      .map(resonanceToPeak)
      .sort((a, b) => b.ppm - a.ppm)
  }));
}

export function resonanceToPeak(resonance: NmrResonance): SpectrumPeak {
  const count = Math.max(1, resonance.equivalentNuclei ?? resonance.atomRefs.length);
  const estimated = isRuleEstimatedResonance(resonance) ? { estimated: true } : {};
  const reference = comparisonPpm(resonance);
  const alternative = reference !== undefined ? { alternativePpm: reference } : {};
  if (resonance.nucleus === "13C") {
    return { ppm: resonance.deltaPpm, nC: count, ...estimated, ...alternative };
  }
  const exchangeableKind = exchangeableResonanceKind(resonance);
  const exchangeable = isExchangeableResonance(resonance)
    ? {
        exchangeable: true,
        ...(exchangeableKind ? { exchangeableKind } : {}),
        ...(estimated.estimated ? { estimate: true } : {}),
        note: EXCHANGEABLE_PROTON_NOTE
      }
    : {};
  // A split CH2 hydrogen: the predicted mean moved by a rule-of-thumb half-gap, so always an estimate.
  const mean = diastereotopicMeanPpm(resonance);
  const split = isDiastereotopicSplitResonance(resonance)
    ? { estimated: true, estimate: true, diastereotopic: true, ...(mean !== undefined ? { splitMeanPpm: mean } : {}), note: DIASTEREOTOPIC_SPLIT_NOTE }
    : {};
  const multiplicity = resonance.multiplet?.label ?? MULTIPLET_LABEL;
  const couplings = resonance.multiplet?.couplings ?? [];
  const jHz = couplings.map(coupling => coupling.jHz);
  // An "m" label names no coupling pattern, so keep the predictor's partner counts for drawing it.
  const partners = multiplicity === MULTIPLET_LABEL && !isExchangeableResonance(resonance)
    ? usableMultipletPartners(jHz, couplings.map(coupling => coupling.partnerCount))
    : undefined;
  return {
    ppm: resonance.deltaPpm,
    nH: count,
    multiplicity,
    jHz,
    ...(partners ? { jPartners: partners } : {}),
    ...estimated,
    ...alternative,
    ...exchangeable,
    ...split
  };
}
