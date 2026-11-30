import type { Nucleus, StructureSource } from "@nmr-game/core";
import type { ModelDownloadProgress, NmrPredictionResult } from "@nmr-game/core/predictor";

export type ModelLoadState = "idle" | "loading" | "loaded" | "unavailable";

export type PredictionRequest = {
  structure: StructureSource;
  nuclei: readonly Nucleus[];
  atomIds: readonly (string | null)[];
};

export type WorkerRequest =
  | { kind: "loadModel" }
  | { kind: "predict"; id: number; request: PredictionRequest }
  | { kind: "cancel"; id: number };

export type ModelUpdate =
  | { kind: "modelState"; state: "loaded" | "unavailable" }
  | { kind: "modelProgress"; progress: ModelDownloadProgress };

export type WorkerResponse =
  | ModelUpdate
  | { kind: "ready"; stage: "worker" | "lookup" }
  | { kind: "result"; id: number; prediction: WorkerPrediction }
  | { kind: "error"; id: number; message: string };

export interface WorkerPrediction {
  result: NmrPredictionResult;
  /** Native atom IDs in the predictor's atom order. */
  atomIds: (string | null)[];
}

export interface GamePredictorWorker {
  loadModel(): void;
  predict(request: PredictionRequest, signal: AbortSignal): Promise<WorkerPrediction>;
  close(): void;
}
