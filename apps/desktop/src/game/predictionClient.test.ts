import { afterEach, expect, it, vi } from "vitest";
import { createPredictionWorker } from "./predictionClient";
import type { PredictionRequest } from "./predictionProtocol";

afterEach(() => vi.unstubAllGlobals());

it("starts a module worker and cancels a request before accepting any later response", async () => {
  const worker = Object.assign(new EventTarget(), { postMessage: vi.fn(), terminate: vi.fn() });
  const createWorker = vi.fn(function () { return worker; });
  vi.stubGlobal("Worker", createWorker);
  const modelState = vi.fn();
  const onCrash = vi.fn();
  const client = createPredictionWorker(modelState, onCrash);
  expect(createWorker).toHaveBeenCalledWith(expect.any(URL), { type: "module" });

  client.loadModel();
  expect(worker.postMessage).toHaveBeenCalledExactlyOnceWith({ kind: "loadModel" });
  worker.dispatchEvent(new MessageEvent("message", {
    data: { kind: "modelProgress", progress: { downloadedBytes: 4, totalBytes: 8, finished: false } }
  }));
  expect(modelState).toHaveBeenCalledExactlyOnceWith({
    kind: "modelProgress", progress: { downloadedBytes: 4, totalBytes: 8, finished: false }
  });

  const request: PredictionRequest = {
    structure: { format: "smiles", value: "CCO" }, nuclei: ["1H"], atomIds: []
  };
  const controller = new AbortController();
  const sent = client.predict(request, controller.signal);
  expect(worker.postMessage).toHaveBeenCalledWith({ kind: "predict", id: 1, request });
  controller.abort();
  await expect(sent).rejects.toMatchObject({ name: "AbortError" });
  expect(worker.postMessage).toHaveBeenCalledWith({ kind: "cancel", id: 1 });

  const next = client.predict(request, new AbortController().signal);
  worker.dispatchEvent(new MessageEvent("message", { data: { kind: "error", id: 1, message: "Stale error" } }));
  worker.dispatchEvent(new Event("messageerror"));
  await expect(next).rejects.toThrow("unreadable response");
  expect(worker.terminate).toHaveBeenCalledOnce();
  expect(onCrash).toHaveBeenCalledOnce();
  worker.dispatchEvent(new MessageEvent("message", { data: { kind: "modelState", state: "loaded" } }));
  expect(modelState).toHaveBeenCalledOnce();
});
