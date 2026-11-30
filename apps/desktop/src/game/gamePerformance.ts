import type { GamePrediction } from "./gameSnapshot";

const prefix = "spectrum-match";
const enabled = typeof window !== "undefined" &&
  new URLSearchParams(window.location.search).get("perf") === "1";
let nextEdit = 0;
const edits = new WeakMap<GamePrediction, number>();

export function markGameReady(stage: "worker" | "lookup" | "model"): void {
  if (!enabled) return;
  const mark = performance.mark(`${prefix}:${stage}-ready`);
  if (import.meta.env.DEV) console.info(`[${prefix}] ${stage} ready at ${Math.round(mark.startTime)} ms`);
}

export function markGameEdit(): number | undefined {
  if (!enabled) return undefined;
  const edit = ++nextEdit;
  performance.mark(`${prefix}:${edit}:edit`);
  return edit;
}

/** `run` ends the debounce, `result` is the worker's reply, `publish` is just before the scored snapshot is published. */
export function markGamePrediction(edit: number | undefined, stage: "run" | "result" | "publish"): void {
  if (edit !== undefined) performance.mark(`${prefix}:${edit}:${stage}`);
}

export function trackGamePrediction(prediction: GamePrediction, edit: number | undefined): void {
  if (edit !== undefined) edits.set(prediction, edit);
}

export function markGameDock(prediction: GamePrediction): void {
  const edit = edits.get(prediction);
  if (edit === undefined) return;
  edits.delete(prediction);
  const name = `${prefix}:${edit}`;
  performance.mark(`${name}:dock`);
  const debounce = performance.measure(`${name}:debounce`, `${name}:edit`, `${name}:run`);
  const run = performance.measure(`${name}:prediction`, `${name}:run`, `${name}:result`);
  // Scoring and the structure-hash check run between the worker's reply and publication.
  const scoring = performance.measure(`${name}:scoring`, `${name}:result`, `${name}:publish`);
  const dock = performance.measure(`${name}:render`, `${name}:publish`, `${name}:dock`);
  const total = performance.measure(`${name}:edit-to-dock`, `${name}:edit`, `${name}:dock`);
  if (import.meta.env.DEV) console.info(`[${prefix}] ${prediction.predictorId}`, {
    debounceMs: Math.round(debounce.duration),
    predictionMs: Math.round(run.duration),
    scoringMs: Math.round(scoring.duration),
    renderMs: Math.round(dock.duration),
    totalMs: Math.round(total.duration)
  });
}
