import { afterEach, expect, it, vi } from "vitest";
import type { WorkerRequest } from "./predictionProtocol";

const { loadGamePredictor, sharedLookupPredictor } = vi.hoisted(() => ({
  loadGamePredictor: vi.fn(),
  sharedLookupPredictor: vi.fn()
}));

vi.mock("@nmr-game/core/predictor", () => ({
  loadGamePredictor, sharedLookupPredictor, PREDICTION_OPTIONS: {}
}));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.resetModules();
});

it("warms lookup at worker startup and uses each warmed predictor for later requests", async () => {
  const lookup = { predict: vi.fn(async () => ({})) };
  const model = { predict: vi.fn(async () => ({})) };
  sharedLookupPredictor.mockResolvedValue(lookup);
  loadGamePredictor.mockResolvedValue(model);
  const host = Object.assign(new EventTarget(), { postMessage: vi.fn() });
  vi.stubGlobal("self", host);
  await import("./prediction.worker");
  expect(sharedLookupPredictor).toHaveBeenCalledOnce();
  expect(lookup.predict).toHaveBeenCalledOnce();
  expect(host.postMessage.mock.calls.map(([message]) => message.kind)).toEqual(["ready", "ready"]);

  const post = (data: WorkerRequest) => host.dispatchEvent(new MessageEvent("message", { data }));
  const request = { structure: { format: "smiles", value: "CC" } as const, nuclei: ["1H"] as const, atomIds: [] };
  post({ kind: "predict", id: 1, request });
  await vi.waitFor(() => expect(host.postMessage).toHaveBeenCalledWith(expect.objectContaining({ kind: "result", id: 1 })));
  expect(lookup.predict).toHaveBeenCalledTimes(2);
  expect(sharedLookupPredictor).toHaveBeenCalledOnce();

  post({ kind: "loadModel" });
  await vi.waitFor(() => expect(host.postMessage).toHaveBeenCalledWith({ kind: "modelState", state: "loaded" }));
  expect(model.predict).toHaveBeenCalledOnce();
  post({ kind: "predict", id: 2, request });
  await vi.waitFor(() => expect(host.postMessage).toHaveBeenCalledWith(expect.objectContaining({ kind: "result", id: 2 })));
  expect(model.predict).toHaveBeenCalledTimes(2);
  expect(lookup.predict).toHaveBeenCalledTimes(2);
});

it("logs why the model failed to load and reports it unavailable", async () => {
  const failure = new Error("checksum mismatch");
  sharedLookupPredictor.mockResolvedValue({ predict: vi.fn(async () => ({})) });
  loadGamePredictor.mockRejectedValue(failure);
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  const host = Object.assign(new EventTarget(), { postMessage: vi.fn() });
  vi.stubGlobal("self", host);
  await import("./prediction.worker");
  host.dispatchEvent(new MessageEvent("message", { data: { kind: "loadModel" } satisfies WorkerRequest }));
  await vi.waitFor(() => expect(host.postMessage).toHaveBeenCalledWith({ kind: "modelState", state: "unavailable" }));
  expect(warn).toHaveBeenCalledWith("NMR model failed to load", failure);
});
