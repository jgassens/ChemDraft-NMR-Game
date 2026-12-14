/**
 * The page's only NMR predictor: the ChemDraft predictor in the game's prediction worker (GNN with the
 * HOSE lookup as fallback, plus the game's diastereotopic split and exchangeable-proton rules). The
 * worker scores with the HOSE lookup tables while the GNN model downloads, and keeps doing so if the
 * model cannot load. A crashed worker is replaced by a fresh one that uses the lookup tables, and every
 * prediction the crash cut short is asked again of the replacement (once), so it is not lost.
 *
 * Each request asks for one nucleus, the one the page shows (the ¹H | ¹³C toggle, nucleus.ts), not both:
 * the live prediction runs after every edit, and asking for both would run the GNN twice per edit for a
 * spectrum nobody is looking at. The toggle is pressed rarely, and pressing it asks again.
 */
import type { Nucleus, StructureSource } from "@nmr-game/core";
import type { ModelDownloadProgress } from "@nmr-game/core/predictor";
import { createPredictionWorker } from "../predictionClient";
import type { GamePredictorWorker, WorkerPrediction } from "../predictionProtocol";

export type ModelState = "loading" | "loaded" | "unavailable";

export interface ModelStatus {
  state: ModelState;
  progress?: ModelDownloadProgress;
}

export interface MarkPredictor {
  /**
   * Prediction of one structure for `nucleus` (¹H when not given). `atomIds` label the structure's atoms in
   * connection-table order.
   */
  predict(structure: StructureSource, atomIds: readonly string[], signal: AbortSignal, nucleus?: Nucleus): Promise<WorkerPrediction>;
  close(): void;
}

export type WorkerFactory = (
  onModelUpdate: Parameters<typeof createPredictionWorker>[0], onCrash: () => void
) => GamePredictorWorker;

export function createMarkPredictor(
  onStatus: (status: ModelStatus) => void,
  factory: WorkerFactory = createPredictionWorker
): MarkPredictor {
  let status: ModelStatus = { state: "loading" };
  const publish = (next: ModelStatus) => {
    status = next;
    onStatus(status);
  };
  let worker: GamePredictorWorker;
  /** Counts the workers started; a prediction that fails after it changed was cut short by a crash. */
  let generation = 0;
  const start = (loadModel: boolean) => {
    generation++;
    worker = factory(update => {
      if (update.kind === "modelState") publish({ state: update.state });
      else if (status.state === "loading") publish({ state: "loading", progress: update.progress });
    }, () => {
      // A replacement worker never retries the download: it predicts with the HOSE lookup tables.
      if (status.state !== "unavailable") publish({ state: "unavailable" });
      start(false);
    });
    if (loadModel) worker.loadModel();
  };
  start(true);
  publish(status);
  const predict = (
    structure: StructureSource, atomIds: readonly string[], signal: AbortSignal, nucleus: Nucleus, retries: number
  ): Promise<WorkerPrediction> => {
    const startedOn = generation;
    return worker.predict({ structure, nuclei: [nucleus], atomIds }, signal).catch((error: unknown) => {
      // The worker crashed under this request and a replacement started: ask the replacement.
      if (retries > 0 && !signal.aborted && generation !== startedOn) return predict(structure, atomIds, signal, nucleus, retries - 1);
      throw error;
    });
  };
  return {
    predict: (structure, atomIds, signal, nucleus = "1H") => predict(structure, atomIds, signal, nucleus, 1),
    close: () => worker.close()
  };
}
