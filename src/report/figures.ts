/** linkedFigure sections for target and predicted spectra. */
import type { PluginLinkedFigurePeak, PluginLinkedFigureSection } from "@chemdraft/plugin-api";
import type { NmrPredictionResult } from "@chemdraft/plugin-nmr-predictor/src/domain/contracts";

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

/** Every shift a target spectrum can draw: primary values and, when present, increment alternatives. */
export function spectrumShifts(spectrum: Spectrum): number[] {
  return spectrum.peaks.flatMap((peak) => (peak.alternativePpm === undefined ? [peak.ppm] : [peak.ppm, peak.alternativePpm]));
}

/** Every shift the predicted figure of a nucleus can draw, alternatives included. */
export function predictionShifts(result: NmrPredictionResult, nucleus: Nucleus): number[] {
  return result.resonances
    .filter((resonance) => resonance.nucleus === nucleus)
    .flatMap((resonance) =>
      resonance.crossCheck ? [resonance.deltaPpm, resonance.crossCheck.incrementPpm] : [resonance.deltaPpm]
    );
}

/** Labels for the host's HOSE / increment dropdown (same wording as the NMR predictor plugin). */
const COMPARISON = { primaryLabel: "HOSE", alternativeLabel: "increment", alternativeMarker: "ᵢ" } as const;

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

/** "Target spectrum": peaks only, no structure and no atom links. */
export function targetFigure(spectrum: Spectrum, kind: PuzzleKind, domain: PpmDomain): PluginLinkedFigureSection {
  const peaks: PluginLinkedFigurePeak[] = spectrum.peaks.map((peak, index) => {
    const figurePeak: PluginLinkedFigurePeak = {
      id: `target-${spectrum.nucleus}-${index}`,
      ppm: peak.ppm,
      intensity: peak.nH ?? peak.nC ?? 1,
      label: targetPeakLabel(spectrum.nucleus, peak),
      atomIndices: []
    };
    // A target made from a prediction keeps the predictor's rule-estimate flag; measured peaks never have it.
    if (peak.estimated) figurePeak.estimated = true;
    if (peak.alternativePpm !== undefined) figurePeak.alternativePpm = peak.alternativePpm;
    const couplings = targetCouplings(peak);
    if (couplings) figurePeak.couplings = couplings;
    return figurePeak;
  });
  const anyEstimated = peaks.some((peak) => peak.estimated);
  return {
    kind: "linkedFigure",
    title: `Target spectrum · ${nucleusLabel(spectrum.nucleus)}`,
    caption:
      kind === "code"
        ? "Target from the puzzle code (itself a predicted spectrum). " +
          (anyEstimated ? "Muted italic peaks are rule estimates, not database matches. " : "") +
          "Peak height is the number of nuclei."
        : "Target: measured peak list entered by your teacher. Peak height is the number of nuclei given in the list.",
    spectrum: {
      nucleus: spectrum.nucleus,
      domain,
      reversed: true,
      peaks,
      ...(peaks.some((peak) => peak.alternativePpm !== undefined) ? { comparison: { ...COMPARISON } } : {})
    }
  };
}

/** "Your molecule (predicted)": the predictor's resonances, linked to the drawn structure's atoms. */
export function predictedFigure(
  result: NmrPredictionResult,
  nucleus: Nucleus,
  domain: PpmDomain
): PluginLinkedFigureSection {
  const depictionAtoms = result.depiction ? new Set(result.depiction.atoms.map((atom) => atom.index)) : undefined;
  const resonances = result.resonances.filter((resonance) => resonance.nucleus === nucleus);
  const estimatedCount = resonances.filter((resonance) => resonance.evidence?.method === "rule-estimated").length;
  const peaks: PluginLinkedFigurePeak[] = resonances.map((resonance) => {
    const atomIndices = resonance.atomRefs
      .map((ref) => ref.sourceAtomIndex)
      .filter((index) => !depictionAtoms || depictionAtoms.has(index));
    const peak: PluginLinkedFigurePeak = {
      id: resonance.id,
      ppm: resonance.deltaPpm,
      intensity: resonance.equivalentNuclei ?? 1,
      label: resonance.deltaPpm.toFixed(2),
      atomIndices
    };
    // Keep the predictor's own disclosure: rule estimates are flagged on the peak itself.
    if (resonance.evidence?.method === "rule-estimated") peak.estimated = true;
    if (resonance.crossCheck) peak.alternativePpm = resonance.crossCheck.incrementPpm;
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
      "Predicted spectrum of the molecule you drew (HOSE-code lookup in nmrshiftdb2-derived statistics; approximate). " +
      (estimatedCount > 0 ? "Muted italic peaks are rule estimates, not database matches. " : "") +
      (nucleus === "1H" ? "Multiplicities and J are first-order estimates. " : "") +
      "Peak height is the predicted number of equivalent nuclei, not an integral. Hover a peak to highlight its atoms.",
    spectrum: {
      nucleus,
      domain,
      reversed: true,
      peaks,
      ...(peaks.some((peak) => peak.alternativePpm !== undefined) ? { comparison: { ...COMPARISON } } : {})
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
