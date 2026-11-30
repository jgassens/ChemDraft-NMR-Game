import {
  isRuleEstimatedResonance, nucleusLabel, resonanceToPeak,
  type Nucleus, type PuzzleKind, type SpectraScore, type SpectrumPeak
} from "@nmr-game/core";
import {
  isModelResonance, nucleusSource, predictorIdOf, restrictPredictorId,
  type ModelDownloadProgress, type NucleusSource
} from "@nmr-game/core/predictor";
import type { GameDrawing } from "./gameDrawing";
import type { ModelLoadState, WorkerPrediction } from "./predictionProtocol";

export type GameStatus = "starting" | "pending" | "empty" | "tooMany" | "unsupported" | "predictionFailed" | "scored";
/**
 * Where one predicted shift came from:
 * - `model`: the GNN;
 * - `lookup`: a HOSE lookup-table value (the lookup engine, or the GNN engine's lookup fallback);
 * - `rule`: a fixed rule estimate with no database match, such as the game's exchangeable-proton table
 *   or the lookup engine's rule fallback.
 */
export type PeakProvenance = "model" | "lookup" | "rule";
/**
 * A spectrum's provenance names the predictor behind it: `model` when any shift is a GNN value,
 * `lookup` when the lookup engine ran or any shift is a lookup value, `rule` when every shift is a rule
 * estimate from the model engine's path, and `none` when it has no peaks. Per-shift sources are on the peaks.
 */
export type Provenance = PeakProvenance | "none";

export interface TargetSpectrum {
  nucleus: Nucleus;
  label: string;
  peaks: (SpectrumPeak & { label: string })[];
}

export interface GamePuzzle {
  kind: PuzzleKind;
  /** Stable within a playthrough, including when a pasted code is opened again. */
  id?: string;
  /** Zero-based starter index, null for a pasted target. */
  index: number | null;
  total: number;
  label: string;
  level?: number;
  levelName?: string;
  levelPosition?: { index: number; total: number };
  endsLevel?: boolean;
  name?: string;
  formulaHint?: string;
  predictorId?: string;
  target: TargetSpectrum[];
}

export interface PredictedPeak extends SpectrumPeak {
  id: string;
  label: string;
  atomIds: string[];
  provenance: PeakProvenance;
  flags: string[];
}

export interface GamePrediction {
  objectId: string;
  predictorId: string;
  spectra: {
    nucleus: Nucleus;
    label: string;
    provenance: Provenance;
    source: NucleusSource;
    peaks: PredictedPeak[];
  }[];
  warnings: { code: string; message: string }[];
}

export interface GameSnapshot {
  status: GameStatus;
  puzzle: GamePuzzle | null;
  prediction: GamePrediction | null;
  score: (SpectraScore & { unmatchedTargetPeaks: number; unmatchedPredictedPeaks: number }) | null;
  solved: boolean;
  moves: number;
  solvedInMoves: number | null;
  modelLoadState: ModelLoadState;
  modelProgress?: ModelDownloadProgress;
  /** Present only when the live predictor differs from the predictor that generated the target. */
  predictorNote?: PredictorNote;
  showIntro: boolean;
  givenUp: boolean;
  errors: { drawing?: string; puzzle?: string; teacher?: string };
}

export interface PredictorNote {
  /** The predictor id that generated the target. */
  target: string;
  /** The predictor id of the live prediction. */
  live: string;
}

/**
 * The note for a scored code target whose live predictor id differs from the target's. Both ids are
 * narrowed to the target's nuclei first, so a mixed id that agrees on those nuclei gives no note.
 */
export function predictorNoteFor(puzzle: GamePuzzle | null, prediction: GamePrediction | null): PredictorNote | undefined {
  if (!puzzle?.predictorId || !prediction) return undefined;
  const nuclei = puzzle.target.map(spectrum => spectrum.nucleus);
  const target = restrictPredictorId(puzzle.predictorId, nuclei);
  const live = restrictPredictorId(prediction.predictorId, nuclei);
  return target === live ? undefined : { target, live };
}

/** Each value only from its true source: the GNN, a rule estimate, otherwise a HOSE lookup value. */
export function peakProvenance(resonance: Parameters<typeof isModelResonance>[0]): PeakProvenance {
  if (isModelResonance(resonance)) return "model";
  if (isRuleEstimatedResonance(resonance)) return "rule";
  return "lookup";
}

function spectrumProvenance(peaks: readonly PredictedPeak[], source: NucleusSource): Provenance {
  if (peaks.length === 0) return "none";
  if (peaks.some(peak => peak.provenance === "model")) return "model";
  if (source === "lookup" || peaks.some(peak => peak.provenance === "lookup")) return "lookup";
  return "rule";
}

export function peakLabel(nucleus: Nucleus, peak: SpectrumPeak): string {
  const parts: string[] = [];
  if (peak.multiplicity) parts.push(peak.multiplicity);
  if (peak.nH !== undefined) parts.push(`${peak.nH}H`);
  if (peak.nC !== undefined && peak.nC > 1) parts.push(`${peak.nC}C`);
  if (peak.jHz?.length) parts.push(`J ${peak.jHz.map(j => j.toFixed(1)).join(", ")} Hz`);
  const shift = `${peak.estimated ? "≈" : ""}${peak.ppm.toFixed(nucleus === "1H" ? 2 : 1)}`;
  return parts.length ? `${shift} (${parts.join(", ")})` : shift;
}

export function predictionSnapshot(drawing: GameDrawing, prediction: WorkerPrediction, nuclei: readonly Nucleus[]): GamePrediction {
  const { result, atomIds } = prediction;
  return {
    objectId: drawing.objectId,
    predictorId: predictorIdOf(result, nuclei),
    warnings: [
      ...drawing.warnings.map(message => ({ code: "drawing.conversion", message })),
      ...result.warnings.map(({ code, message }) => ({ code, message }))
    ],
    spectra: nuclei.map(nucleus => {
      const peaks = result.resonances.filter(resonance => resonance.nucleus === nucleus).map((resonance): PredictedPeak => {
        const peak = resonanceToPeak(resonance);
        return {
          ...peak,
          id: resonance.id,
          label: peakLabel(nucleus, peak),
          provenance: peakProvenance(resonance),
          atomIds: [...new Set(resonance.atomRefs.flatMap(ref => atomIds[ref.sourceAtomIndex] ?? []))],
          flags: [...resonance.flags]
        };
      }).sort((a, b) => b.ppm - a.ppm);
      const source = nucleusSource(result, nucleus);
      return {
        nucleus,
        label: `Predicted ${nucleusLabel(nucleus)} spectrum`,
        source,
        provenance: spectrumProvenance(peaks, source),
        peaks
      };
    })
  };
}
