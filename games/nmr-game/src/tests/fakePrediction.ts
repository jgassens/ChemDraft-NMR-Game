import type { NmrPredictionResult, NmrResonance } from "@chemdraft/plugin-nmr-predictor/src/domain/contracts";
import type { Spectrum } from "../domain/spectrum";

/**
 * What made each nucleus, as GnnShiftPredictor v0.4.0 reports it: `gnn` (default: the first resonance a
 * declined rule estimate, the rest GNN values), `model-unavailable` / `inference-failed` (every
 * resonance a HOSE value plus that nucleus's NMR_GNN_MODEL_UNAVAILABLE / NMR_GNN_INFERENCE_FAILED
 * warning, with details.nucleus), `model-declined` (every resonance HOSE, no warning of either kind).
 */
export type FakeSources = Partial<Record<"1H" | "13C", "gnn" | "model-unavailable" | "inference-failed" | "model-declined">>;

export function fakeResult(
  spectra: Spectrum[],
  warnings: string[] = [],
  options: { modelUnavailable?: boolean; sources?: FakeSources } = {}
): NmrPredictionResult {
  let atom = 0;
  const resonances: NmrResonance[] = [];
  const sourceWarnings: NmrPredictionResult["warnings"][number][] = [];
  for (const spectrum of spectra) {
    const source = options.sources?.[spectrum.nucleus] ?? "gnn";
    const label = spectrum.nucleus === "1H" ? "¹H" : "¹³C";
    if (source === "model-unavailable") {
      sourceWarnings.push({
        code: "NMR_GNN_MODEL_UNAVAILABLE",
        message: `The ${label} GNN model is unavailable (load-failed); ${label} shifts are HOSE lookup values.`,
        severity: "warning",
        details: { nucleus: spectrum.nucleus, reason: "load-failed" }
      });
    } else if (source === "inference-failed") {
      sourceWarnings.push({
        code: "NMR_GNN_INFERENCE_FAILED",
        message: `GNN inference failed for ${label}; ${label} shifts are HOSE lookup values.`,
        severity: "warning",
        details: { nucleus: spectrum.nucleus }
      });
    }
    spectrum.peaks.forEach((peak, index) => {
      const atomIndex = atom++;
      const estimate = index === 0;
      const gnn = !estimate && !options.modelUnavailable && source === "gnn";
      resonances.push({
        id: `${spectrum.nucleus}-${index}`,
        nucleus: spectrum.nucleus,
        deltaPpm: peak.ppm,
        atomRefs: [{ sourceAtomIndex: atomIndex, element: "C" }],
        equivalentNuclei: spectrum.nucleus === "1H" ? peak.nH : (peak.nC ?? 1),
        ...(gnn
          ? {
              source: "model" as const,
              method: "GNN prediction" as const,
              tier: "high" as const,
              evidence: { method: "gnn" as const },
              ...(peak.alternativePpm !== undefined
                ? { reference: { method: "HOSE lookup" as const, deltaPpm: peak.alternativePpm, matchedSphere: 3, sampleCount: 20 } }
                : {})
            }
          : estimate
            ? { source: "rule-estimate" as const, method: "HOSE lookup" as const, evidence: { method: "rule-estimated" as const } }
            : {
                source: "lookup" as const,
                method: "HOSE lookup" as const,
                evidence: { method: "hose-fragment" as const, matchedSphere: 3, sampleCount: 20 }
              }),
        ...(spectrum.nucleus === "1H"
          ? {
              multiplet: {
                label: peak.multiplicity ?? "s",
                couplings: (peak.jHz ?? []).map((jHz) => ({ jHz, partnerCount: 2, kind: "vicinal" as const }))
              }
            }
          : {}),
        flags: []
      });
    });
  }
  return {
    schemaVersion: "1",
    sourceFingerprint: "fp",
    backend: { id: "fake", version: "0", method: "fake" },
    resonances,
    warnings: [
      ...(options.modelUnavailable
        ? [
            {
              code: "NMR_GNN_MODEL_UNAVAILABLE",
              message: "The ¹H GNN model is unavailable (load-failed); ¹H shifts are HOSE lookup values.",
              severity: "warning" as const
            }
          ]
        : []),
      ...sourceWarnings,
      ...warnings.map((message) => ({ code: "NMR_NO_FRAGMENT_MATCH", message, severity: "warning" as const }))
    ],
    generatedAt: "1970-01-01T00:00:00.000Z",
    depiction: {
      atoms: Array.from({ length: atom }, (_, index) => ({ index, x: index, y: 0, element: "C" })),
      bonds: []
    }
  };
}

