import type { GamePredictorWorker, ModelUpdate, WorkerPrediction, WorkerRequest, WorkerResponse } from "./predictionProtocol";
import { markGameReady } from "./gamePerformance";

export function createPredictionWorker(
  onModelUpdate: (update: ModelUpdate) => void,
  onCrash: () => void
): GamePredictorWorker {
  const worker = new Worker(new URL("./prediction.worker.ts", import.meta.url), { type: "module" });
  let nextId = 0;
  let closed: Error | undefined;
  const pending = new Map<number, (outcome: WorkerPrediction | Error) => void>();
  const send = (message: WorkerRequest) => worker.postMessage(message);

  function close(error: Error) {
    if (closed) return;
    closed = error;
    worker.terminate();
    for (const finish of pending.values()) finish(error);
  }

  worker.addEventListener("message", ({ data }: MessageEvent<WorkerResponse>) => {
    if (closed) return;
    if (data.kind === "ready") markGameReady(data.stage);
    else if (data.kind === "modelState" || data.kind === "modelProgress") {
      if (data.kind === "modelState" && data.state === "loaded") markGameReady("model");
      onModelUpdate(data);
    }
    else pending.get(data.id)?.(data.kind === "result" ? data.prediction : new Error(data.message));
  });
  function crash(message: string) {
    if (closed) return;
    close(new Error(message));
    onCrash();
  }
  worker.addEventListener("error", event => crash(event.message || "The predictor worker stopped."));
  worker.addEventListener("messageerror", () => crash("The predictor worker returned an unreadable response."));

  return {
    loadModel: () => send({ kind: "loadModel" }),
    predict(request, signal) {
      return new Promise((resolve, reject) => {
        if (closed) return reject(closed);
        if (signal.aborted) return reject(signal.reason);
        const id = ++nextId;
        const abort = () => {
          finish(signal.reason);
          if (!closed) send({ kind: "cancel", id });
        };
        const finish = (outcome: WorkerPrediction | Error) => {
          signal.removeEventListener("abort", abort);
          pending.delete(id);
          if (outcome instanceof Error) reject(outcome);
          else resolve(outcome);
        };
        pending.set(id, finish);
        signal.addEventListener("abort", abort, { once: true });
        try {
          send({ kind: "predict", id, request });
        } catch (error) {
          finish(error instanceof Error ? error : new Error(String(error)));
        }
      });
    },
    close: () => close(new Error("The predictor worker was closed."))
  };
}
