/**
 * Adapter from the ChemDraft predictor's ¹H peaks to the multiplets Mark Elliott's spectrum renderer
 * draws. The shifts, proton counts, multiplicity labels and first-order couplings (with partner counts)
 * are the predictor's; only the stick construction (his successive 1:1 doublet convolution, 400 MHz) is
 * his. Nothing here predicts anything.
 */
import {
  isRuleEstimatedResonance, MULTIPLET_LABEL, multiplicityPartners, resonanceToPeak, usableMultipletPartners,
  type Nucleus, type SpectrumPeak
} from "@nmr-game/core";
import { isModelResonance, type NmrPredictionResult } from "@nmr-game/core/predictor";

/** Where one peak's shift came from. */
export type PeakSource = "gnn" | "hose" | "rule";

export interface MultipletStick {
  ppm: number;
  intensity: number;
}

/** One multiplet as Mark's renderer reads it, plus the provenance the page must keep visible. */
export interface MarkMultiplet {
  /** The nucleus; absent means ¹H. A ¹³C peak (carbonSpectrum.ts) is a proton-decoupled singlet. */
  nucleus?: Nucleus;
  shift: number;
  /** ¹H: the integration (proton count). ¹³C: the number of equivalent carbons (the line's height), not an integration. */
  integration: number;
  multiplicity: string;
  /** One J value per coupled partner (a triplet of 7 Hz is [7, 7]), as his stick builder expects. */
  jCouplings: number[];
  isExchangeable: boolean;
  isDiastereotopic: boolean;
  /** A rule estimate (diastereotopic split half, exchangeable proton, HOSE no-match estimate). */
  isEstimate: boolean;
  source: PeakSource;
  /** Graph atom indices this peak belongs to (from the request's atom ids). */
  atoms: number[];
  sticks: MultipletStick[];
}

export const SPECTROMETER_MHZ = 400;

/** Above this many coupled partners the peak is drawn as one line rather than 2^n sticks. */
const MAX_COUPLED_PARTNERS = 11;

/**
 * Mark's generateMultipletSticks: successive 1:1 doublet convolution of every coupling, sticks within
 * 0.0012 ppm merged, optional second-order roofing, total area normalised to the proton count.
 */
export function generateMultipletSticks(
  centerPpm: number, integrationH: number, jCouplingsHz: readonly number[], spectFreqMHz = SPECTROMETER_MHZ, roofDirection = 0
): MultipletStick[] {
  let sticks = [{ offsetPpm: 0, relInt: 1.0 }];
  for (const jHz of jCouplingsHz) {
    if (jHz <= 0.2) continue;
    const halfSplitPpm = (jHz / 2) / spectFreqMHz;
    const nextSticks: typeof sticks = [];
    for (const stick of sticks) {
      nextSticks.push({ offsetPpm: stick.offsetPpm - halfSplitPpm, relInt: stick.relInt * 0.5 });
      nextSticks.push({ offsetPpm: stick.offsetPpm + halfSplitPpm, relInt: stick.relInt * 0.5 });
    }
    sticks = nextSticks;
  }
  sticks.sort((a, b) => a.offsetPpm - b.offsetPpm);
  const merged: typeof sticks = [];
  for (const stick of sticks) {
    const previous = merged[merged.length - 1];
    if (previous && Math.abs(stick.offsetPpm - previous.offsetPpm) < 0.0012) {
      const totalInt = previous.relInt + stick.relInt;
      previous.offsetPpm = (previous.offsetPpm * previous.relInt + stick.offsetPpm * stick.relInt) / totalInt;
      previous.relInt = totalInt;
    } else {
      merged.push({ ...stick });
    }
  }
  if (roofDirection !== 0 && merged.length > 1) {
    const span = merged[merged.length - 1].offsetPpm - merged[0].offsetPpm;
    if (span > 0) {
      for (const stick of merged) stick.relInt *= 1 + roofDirection * 0.16 * (stick.offsetPpm / (span / 2));
    }
  }
  const sumInt = merged.reduce((sum, stick) => sum + stick.relInt, 0) || 1;
  return merged.map(stick => ({ ppm: centerPpm + stick.offsetPpm, intensity: (stick.relInt / sumInt) * integrationH }));
}

/**
 * The per-partner coupling list of a peak: a labelled peak (d, t, dq, ...) uses its label's partner
 * counts, an "m" the predictor's partner counts. A peak with neither (an exchangeable broad singlet, an
 * "m" without counts) has none and is drawn as a single line: couplings are never invented.
 */
export function partnerCouplings(peak: SpectrumPeak): number[] {
  if (peak.exchangeable || !peak.jHz || peak.jHz.length === 0) return [];
  const partners = multiplicityPartners(peak.multiplicity) ??
    (peak.multiplicity === MULTIPLET_LABEL ? usableMultipletPartners(peak.jHz, peak.jPartners ?? []) : undefined);
  if (!partners || partners.length !== peak.jHz.length) return [];
  if (partners.reduce((sum, n) => sum + n, 0) > MAX_COUPLED_PARTNERS) return [];
  return partners.flatMap((count, index) => Array<number>(count).fill(peak.jHz![index]));
}

export function peakSource(resonance: Parameters<typeof isModelResonance>[0]): PeakSource {
  if (isModelResonance(resonance)) return "gnn";
  if (isRuleEstimatedResonance(resonance)) return "rule";
  return "hose";
}

/** A peak of ours as one of Mark's multiplets. */
export function peakToMultiplet(peak: SpectrumPeak, source: PeakSource, atoms: number[] = []): MarkMultiplet {
  const integration = peak.nH ?? 1;
  const isExchangeable = peak.exchangeable === true;
  const jCouplings = partnerCouplings(peak);
  return {
    shift: peak.ppm,
    integration,
    multiplicity: peak.multiplicity ?? MULTIPLET_LABEL,
    jCouplings,
    isExchangeable,
    isDiastereotopic: peak.diastereotopic === true,
    isEstimate: peak.estimated === true || peak.estimate === true || source === "rule",
    source,
    atoms,
    sticks: isExchangeable
      ? [{ ppm: peak.ppm, intensity: integration }]
      : generateMultipletSticks(peak.ppm, integration, jCouplings)
  };
}

/**
 * The ¹H multiplets of a prediction, downfield first. `atomIds` are the worker's atom ids in the
 * predictor's atom order; ids that are graph atom indices map peaks back onto the drawing.
 */
export function predictionToMultiplets(result: NmrPredictionResult, atomIds: readonly (string | null)[] = []): MarkMultiplet[] {
  return result.resonances
    .filter(resonance => resonance.nucleus === "1H")
    .map(resonance => {
      const atoms = [...new Set(resonance.atomRefs.flatMap(ref => {
        const id = atomIds[ref.sourceAtomIndex];
        const index = id == null ? NaN : Number(id);
        return Number.isInteger(index) ? [index] : [];
      }))];
      return peakToMultiplet(resonanceToPeak(resonance), peakSource(resonance), atoms);
    })
    .sort((a, b) => b.shift - a.shift);
}

const SOURCE_LABEL: Readonly<Record<PeakSource, string>> = { gnn: "GNN", hose: "HOSE", rule: "rule estimate" };

export function sourceLabel(source: PeakSource): string {
  return SOURCE_LABEL[source];
}

/** The peak's size as the page writes it: "2H" (integration) or, for ¹³C, "2C" (equivalent carbons). */
export function multipletCount(multiplet: MarkMultiplet): string {
  return `${multiplet.integration}${multiplet.nucleus === "13C" ? "C" : "H"}`;
}

/** Mark's peak annotation, with ≈ in front of a rule estimate. A ¹³C line: its shift to 0.1 ppm, and its carbon count when above one. */
export function multipletLabel(multiplet: MarkMultiplet): string {
  if (multiplet.nucleus === "13C") {
    return `${multiplet.isEstimate ? "≈" : ""}${multiplet.shift.toFixed(1)}${multiplet.integration > 1 ? ` (${multiplet.integration}C)` : ""}`;
  }
  return `${multiplet.isEstimate ? "≈" : ""}${multiplet.shift.toFixed(2)} (${multiplet.multiplicity}, ${multiplet.integration}H)`;
}
