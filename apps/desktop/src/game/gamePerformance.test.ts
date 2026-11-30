// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { GamePrediction } from "./gameSnapshot";

beforeEach(() => {
  window.history.replaceState(null, "", "/?perf=1");
  vi.resetModules();
  performance.clearMarks();
  performance.clearMeasures();
});

afterEach(() => {
  window.history.replaceState(null, "", "/");
  vi.restoreAllMocks();
});

it("starts the render measure at publication, after scoring and the identity check", async () => {
  const perf = await import("./gamePerformance");
  let now = 0;
  vi.spyOn(performance, "now").mockImplementation(() => now);
  const mark = performance.mark.bind(performance);
  vi.spyOn(performance, "mark").mockImplementation((name, options) => mark(name, { startTime: now, ...options }));
  const prediction = { predictorId: "gnn" } as GamePrediction;

  const edit = perf.markGameEdit();
  expect(edit).toBeTypeOf("number");
  now = 250;
  perf.markGamePrediction(edit, "run");
  now = 260;
  perf.markGamePrediction(edit, "result");
  // A slow structure-hash check between the worker's reply and publication.
  now = 460;
  perf.trackGamePrediction(prediction, edit);
  perf.markGamePrediction(edit, "publish");
  now = 470;
  perf.markGameDock(prediction);

  const duration = (phase: string) => performance.getEntriesByName(`spectrum-match:${edit}:${phase}`, "measure")[0]?.duration;
  expect(duration("prediction")).toBe(10);
  expect(duration("scoring")).toBe(200);
  expect(duration("render")).toBe(10);
  expect(duration("edit-to-dock")).toBe(470);
});
