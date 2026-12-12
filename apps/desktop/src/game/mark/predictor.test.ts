import { describe, expect, it, vi } from "vitest";
import type { GamePredictorWorker, WorkerPrediction } from "../predictionProtocol";
import { createMarkPredictor, type ModelStatus, type WorkerFactory } from "./predictor";

/**
 * A mock of createPredictionWorker: each worker keeps its requests pending until the test settles them, and
 * crash() does what the real client does on a worker error (reject every pending request, then onCrash).
 */
function mockWorkers() {
  const workers: {
    loadModel: ReturnType<typeof vi.fn>;
    pending: { structure: string; resolve: (prediction: WorkerPrediction) => void; reject: (error: Error) => void }[];
    crash: () => void;
  }[] = [];
  const factory: WorkerFactory = (_onModelUpdate, onCrash) => {
    const entry: (typeof workers)[number] = { loadModel: vi.fn(), pending: [], crash: () => undefined };
    let closed = false;
    entry.crash = () => {
      closed = true;
      for (const request of entry.pending.splice(0)) request.reject(new Error("The predictor worker stopped."));
      onCrash();
    };
    workers.push(entry);
    const worker: GamePredictorWorker = {
      loadModel: entry.loadModel,
      predict: (request, signal) => new Promise((resolve, reject) => {
        if (closed) return reject(new Error("closed"));
        const record = { structure: request.structure.value, resolve, reject };
        entry.pending.push(record);
        signal.addEventListener("abort", () => {
          entry.pending.splice(entry.pending.indexOf(record), 1);
          reject(signal.reason);
        }, { once: true });
      }),
      close: vi.fn()
    };
    return worker;
  };
  return { workers, factory };
}

const prediction = (tag: string): WorkerPrediction => ({ result: { tag } as unknown as WorkerPrediction["result"], atomIds: [] });

describe("Mark predictor", () => {
  it("asks the replacement worker again for every prediction a crash cut short", async () => {
    const { workers, factory } = mockWorkers();
    const statuses: ModelStatus[] = [];
    const predictor = createMarkPredictor(status => statuses.push(status), factory);
    expect(workers).toHaveLength(1);
    expect(workers[0].loadModel).toHaveBeenCalledTimes(1);

    const target = predictor.predict({ format: "smiles", value: "CCO" }, [], new AbortController().signal);
    const live = predictor.predict({ format: "molfile-v2000", value: "drawn" }, ["0"], new AbortController().signal);
    const aborted = new AbortController();
    const superseded = predictor.predict({ format: "smiles", value: "old" }, [], aborted.signal);
    superseded.catch(() => undefined);
    aborted.abort();
    expect(workers[0].pending.map(request => request.structure)).toEqual(["CCO", "drawn"]);

    workers[0].crash();
    await Promise.resolve();
    await Promise.resolve();
    expect(workers).toHaveLength(2);
    expect(workers[1].loadModel).not.toHaveBeenCalled();
    expect(statuses.at(-1)).toEqual({ state: "unavailable" });
    expect(workers[1].pending.map(request => request.structure)).toEqual(["CCO", "drawn"]);

    workers[1].pending[0].resolve(prediction("target"));
    workers[1].pending[1].resolve(prediction("live"));
    await expect(target).resolves.toEqual(prediction("target"));
    await expect(live).resolves.toEqual(prediction("live"));
    await expect(superseded).rejects.toBeDefined();
  });

  it("gives up after one retry and passes ordinary failures through", async () => {
    const { workers, factory } = mockWorkers();
    const predictor = createMarkPredictor(() => undefined, factory);
    const twice = predictor.predict({ format: "smiles", value: "C" }, [], new AbortController().signal);
    workers[0].crash();
    await Promise.resolve();
    await Promise.resolve();
    workers[1].crash();
    await expect(twice).rejects.toThrow("The predictor worker stopped.");
    expect(workers).toHaveLength(3);

    const failing = predictor.predict({ format: "smiles", value: "N" }, [], new AbortController().signal);
    workers[2].pending[0].reject(new Error("no prediction"));
    await expect(failing).rejects.toThrow("no prediction");
    expect(workers).toHaveLength(3);
  });
});
