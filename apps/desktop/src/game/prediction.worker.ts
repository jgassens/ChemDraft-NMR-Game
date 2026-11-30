import { mapMolfileAtomIds, NUCLEI } from "@nmr-game/core";
import {
  loadGamePredictor, PREDICTION_OPTIONS, sharedLookupPredictor, UNSPLIT_PREDICTION_OPTIONS, type NmrPredictor
} from "@nmr-game/core/predictor";
import type { WorkerRequest, WorkerResponse } from "./predictionProtocol";

const running = new Map<number, AbortController>();
const send = (message: WorkerResponse) => self.postMessage(message);
let model: NmrPredictor | undefined;
let loading = false;
let lookup: Promise<NmrPredictor> | undefined;

async function warmPredictor(predictor: NmrPredictor): Promise<NmrPredictor> {
  // Exercise both nuclei once so engine initialization and the first inference run during
  // startup. This result stays in the worker and never enters the game or its scoring path.
  await predictor.predict({ structure: { format: "smiles", value: "CCO" }, nuclei: NUCLEI, options: PREDICTION_OPTIONS });
  return predictor;
}

function prepareLookup(): Promise<NmrPredictor> {
  return lookup ??= sharedLookupPredictor().then(warmPredictor).then(predictor => {
    send({ kind: "ready", stage: "lookup" });
    return predictor;
  }).catch(error => {
    lookup = undefined;
    throw error;
  });
}

self.addEventListener("message", async ({ data }: MessageEvent<WorkerRequest>) => {
  if (data.kind === "loadModel") {
    if (loading || model) return;
    loading = true;
    try {
      const predictor = await loadGamePredictor(progress => {
        if (loading) send({ kind: "modelProgress", progress });
      });
      model = await warmPredictor(predictor);
      send({ kind: "modelState", state: "loaded" });
    } catch (error) {
      // The model state carries no reason, so keep it in the console for whoever is debugging.
      console.warn("NMR model failed to load", error);
      send({ kind: "modelState", state: "unavailable" });
    } finally {
      loading = false;
    }
    return;
  }
  if (data.kind === "cancel") {
    running.get(data.id)?.abort();
    return;
  }

  const { id, request: { structure, nuclei, atomIds, diastereotopicSplit } } = data;
  const controller = new AbortController();
  const { signal } = controller;
  running.set(id, controller);
  try {
    const predictor = model ?? await prepareLookup();
    signal.throwIfAborted();
    const options = diastereotopicSplit === false ? UNSPLIT_PREDICTION_OPTIONS : PREDICTION_OPTIONS;
    const result = await predictor.predict({ structure, nuclei, options }, signal);
    if (!signal.aborted) {
      send({ kind: "result", id, prediction: { result, atomIds: mapMolfileAtomIds(structure, atomIds) } });
    }
  } catch (error) {
    if (!signal.aborted) send({ kind: "error", id, message: error instanceof Error ? error.message : String(error) });
  } finally {
    running.delete(id);
  }
});
send({ kind: "ready", stage: "worker" });
// The first edit can join this promise if startup is still in progress. On failure it can retry.
void prepareLookup().catch(() => {});
