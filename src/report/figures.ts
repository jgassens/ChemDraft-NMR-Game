/** linkedFigure sections for target and predicted spectra. */
import type { PluginLinkedFigurePeak, PluginLinkedFigureSection } from "@chemdraft/plugin-api";
import type { NmrPredictionResult } from "@chemdraft/plugin-nmr-predictor/src/domain/contracts";

import { nucleusSource, predictorForNucleus, type NucleusSource } from "../application/predictor";
import { comparisonPpm, isRuleEstimatedResonance } from "../puzzles/fromPrediction";

import type { PuzzleKind } from "../domain/puzzle";
import { multiplicityPartners, nucleusLabel, type Nucleus, type Spectrum, type SpectrumPeak } from "../domain/spectrum";

export interface PpmDomain {
  min: number;
  max: number;
}

/** One ppm window for both figures of a nucleus: all shifts plus a margin, snapped to clean edges. */
export function sharedDomain(nucleus: Nucleus, shifts: readonly number[]): PpmDomain {
  if (shifts.length === 0) return nucleus === "13C" ? { min: 0, max: 220 } : { min: 0, max: 12 };
  const buffer = nucleus === "13C" ? 10 : 1;
  const snap = nucleus === "13C" ? 5 : 0.5;
  const lo = Math.min(...shifts) - buffer;
  const hi = Math.max(...shifts) + buffer;
  return { min: Math.floor(lo / snap) * snap, max: Math.ceil(hi / snap) * snap };
}

/** Every shift a target spectrum can draw: primary values and, when present, comparison alternatives. */
export function spectrumShifts(spectrum: Spectrum): number[] {
  return spectrum.peaks.flatMap((peak) => (peak.alternativePpm === undefined ? [peak.ppm] : [peak.ppm, peak.alternativePpm]));
}

/** Every shift the predicted figure of a nucleus can draw, alternatives included. */
export function predictionShifts(result: NmrPredictionResult, nucleus: Nucleus): number[] {
  return result.resonances
    .filter((resonance) => resonance.nucleus === nucleus)
    .flatMap((resonance) => {
      const alternative = comparisonPpm(resonance);
      return alternative === undefined ? [resonance.deltaPpm] : [resonance.deltaPpm, alternative];
    });
}

/** Labels for the host's GNN / HOSE lookup dropdown (same wording as the NMR predictor plugin v0.4.0). */
export const GNN_COMPARISON = { primaryLabel: "GNN", alternativeLabel: "HOSE lookup", alternativeMarker: "ₕ" } as const;
/** Labels for an SM3 code target, made by the HOSE predictor v0.2.0: HOSE shifts beside increment estimates. */
export const LEGACY_COMPARISON = { primaryLabel: "HOSE", alternativeLabel: "increment", alternativeMarker: "ᵢ" } as const;

/** The dropdown labels for a target made by `predictor` (a code target's predictor id). */
function comparisonFor(predictor: string | undefined) {
  return predictor?.startsWith("gnn-") ? GNN_COMPARISON : LEGACY_COMPARISON;
}

export const DISAGREEMENT_FLAG = "model-lookup-disagreement";

const ESTIMATE_MARK = "≈";
export const ESTIMATE_CAPTION = "≈ marks a rough estimate (no database match).";

function targetPeakLabel(nucleus: Nucleus, peak: SpectrumPeak): string {
  const decimals = nucleus === "1H" ? 2 : 1;
  const parts: string[] = [];
  if (nucleus === "1H") {
    if (peak.multiplicity) parts.push(peak.multiplicity);
    if (peak.nH !== undefined) parts.push(`${peak.nH}H`);
    if (peak.jHz && peak.jHz.length > 0) parts.push(`J ${peak.jHz.map((j) => j.toFixed(1)).join(", ")} Hz`);
  } else if (peak.nC !== undefined && peak.nC > 1) {
    parts.push(`${peak.nC}C`);
  }
  return parts.length > 0 ? `${peak.ppm.toFixed(decimals)} (${parts.join(", ")})` : peak.ppm.toFixed(decimals);
}

function targetCouplings(peak: SpectrumPeak): PluginLinkedFigurePeak["couplings"] {
  const partners = multiplicityPartners(peak.multiplicity);
  const j = peak.jHz ?? [];
  // Only draw splitting the label and the J values both describe; never invent a J.
  if (!partners || partners.length === 0 || partners.length !== j.length) return undefined;
  return partners.map((partnerCount, index) => ({ jHz: j[index], partnerCount }));
}

/**
 * "Target spectrum": peaks only, no structure and no atom links. `predictor` is a code target's
 * predictor id; it picks the comparison labels (GNN / HOSE lookup, or HOSE / increment for SM3 codes).
 */
export function targetFigure(
  spectrum: Spectrum,
  kind: PuzzleKind,
  domain: PpmDomain,
  predictor?: string
): PluginLinkedFigureSection {
  const peaks: PluginLinkedFigurePeak[] = spectrum.peaks.map((peak, index) => {
    const figurePeak: PluginLinkedFigurePeak = {
      id: `target-${spectrum.nucleus}-${index}`,
      ppm: peak.ppm,
      intensity: peak.nH ?? peak.nC ?? 1,
      label: targetPeakLabel(spectrum.nucleus, peak),
      atomIndices: []
    };
    // Rule estimates are shown by a leading ≈ in the label, never by the host's gray style.
    if (peak.estimated) figurePeak.label = `${ESTIMATE_MARK}${figurePeak.label}`;
    if (peak.alternativePpm !== undefined) figurePeak.alternativePpm = peak.alternativePpm;
    const couplings = targetCouplings(peak);
    if (couplings) figurePeak.couplings = couplings;
    return figurePeak;
  });
  const anyEstimated = spectrum.peaks.some((peak) => peak.estimated);
  return {
    kind: "linkedFigure",
    title: `Target spectrum · ${nucleusLabel(spectrum.nucleus)}`,
    caption:
      kind === "code"
        ? "Target from the puzzle code (itself a predicted spectrum). " +
          (anyEstimated ? ESTIMATE_CAPTION + " " : "").trim()
        : "Target: measured peak list entered by your teacher.",
    spectrum: {
      nucleus: spectrum.nucleus,
      domain,
      reversed: true,
      peaks,
      ...(peaks.some((peak) => peak.alternativePpm !== undefined)
        ? { comparison: { ...comparisonFor(predictor === undefined ? undefined : predictorForNucleus(predictor, spectrum.nucleus)) } }
        : {})
    }
  };
}

/** The opening of a predicted figure's caption: what actually produced this nucleus's shifts. */
export const PREDICTED_SOURCE_CAPTION: Record<NucleusSource, string> = {
  lookup:
    "Predicted spectrum of the molecule you drew (HOSE-code lookup tables in NMRShiftDB2-derived statistics, as you chose; approximate). ",
  "model-unavailable":
    "Predicted spectrum of the molecule you drew (HOSE-code lookup in NMRShiftDB2-derived statistics, because the neural-network model could not load; approximate). ",
  "inference-failed":
    "Predicted spectrum of the molecule you drew (HOSE-code lookup in NMRShiftDB2-derived statistics, because the neural-network model failed to run; approximate). ",
  "model-declined":
    "Predicted spectrum of the molecule you drew (HOSE-code lookup in NMRShiftDB2-derived statistics: the neural-network model declined every atom of this spectrum; approximate). ",
  "no-atoms": "The molecule you drew has no atoms of this nucleus, so there is no predicted spectrum. ",
  gnn: "Predicted spectrum of the molecule you drew (graph neural network trained on NMRShiftDB2 shifts, HOSE lookup where it declines; approximate). "
};

/** "Your molecule (predicted)": the predictor's resonances, linked to the drawn structure's atoms. */
export function predictedFigure(
  result: NmrPredictionResult,
  nucleus: Nucleus,
  domain: PpmDomain
): PluginLinkedFigureSection {
  const depictionAtoms = result.depiction ? new Set(result.depiction.atoms.map((atom) => atom.index)) : undefined;
  const resonances = result.resonances.filter((resonance) => resonance.nucleus === nucleus);
  const estimatedCount = resonances.filter(isRuleEstimatedResonance).length;
  const disagreements = resonances.filter((resonance) => resonance.flags.includes(DISAGREEMENT_FLAG)).length;
  const peaks: PluginLinkedFigurePeak[] = resonances.map((resonance) => {
    const atomIndices = resonance.atomRefs
      .map((ref) => ref.sourceAtomIndex)
      .filter((index) => !depictionAtoms || depictionAtoms.has(index));
    const peak: PluginLinkedFigurePeak = {
      id: resonance.id,
      ppm: resonance.deltaPpm,
      intensity: resonance.equivalentNuclei ?? 1,
      label: `${isRuleEstimatedResonance(resonance) ? ESTIMATE_MARK : ""}${resonance.deltaPpm.toFixed(2)}`,
      atomIndices
    };
    const alternative = comparisonPpm(resonance);
    if (alternative !== undefined) peak.alternativePpm = alternative;
    const couplings = resonance.multiplet?.couplings ?? [];
    if (couplings.length > 0) {
      peak.couplings = couplings.map((coupling) => ({ jHz: coupling.jHz, partnerCount: coupling.partnerCount }));
    }
    return peak;
  });

  const section: PluginLinkedFigureSection = {
    kind: "linkedFigure",
    title: `Your molecule (predicted) · ${nucleusLabel(nucleus)}`,
    caption:
      PREDICTED_SOURCE_CAPTION[nucleusSource(result, nucleus)] +
      (estimatedCount > 0 ? ESTIMATE_CAPTION + " " : "") +
      (disagreements > 0
        ? `The predictor flags ${disagreements === 1 ? "1 peak" : `${disagreements} peaks`} where the GNN and the HOSE lookup disagree; those shifts are less certain. `
        : "") +
      (nucleus === "1H" ? "Multiplicities and J are first-order estimates. " : "") +
      "Hover a peak to highlight its atoms.",
    spectrum: {
      nucleus,
      domain,
      reversed: true,
      peaks,
      ...(peaks.some((peak) => peak.alternativePpm !== undefined) ? { comparison: { ...GNN_COMPARISON } } : {})
    }
  };
  if (result.depiction) {
    section.structure = {
      atoms: result.depiction.atoms.map((atom) => ({ index: atom.index, x: atom.x, y: atom.y, element: atom.element })),
      bonds: result.depiction.bonds.map((bond) => ({ from: bond.from, to: bond.to, order: bond.order }))
    };
  }
  return section;
}
