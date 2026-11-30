// @vitest-environment node
/**
 * The real predictor behind the choice card. Until the student chooses Download, and whenever they
 * chose the lookup tables, the GNN model runtime must not be touched: no GnnModelRuntime is constructed,
 * ONNX Runtime Web is never imported and nothing is fetched. All three are trip-wired here, so any
 * touch fails the test. Choosing Download then does construct the runtime; this one is rigged to fail
 * its load, so the board shows the HOSE fallback honestly (NMR_GNN_MODEL_UNAVAILABLE). The real GNN
 * itself runs in realPredictor.test.ts.
 */
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

const trip = vi.hoisted(() => ({ runtimeConstructed: 0, ortImported: 0, fetched: [] as string[] }));

vi.mock("onnxruntime-web/wasm", () => {
  trip.ortImported += 1;
  throw new Error("ONNX Runtime Web was imported");
});

vi.mock("@chemdraft/plugin-nmr-predictor/src/providers/gnn/runtime", async (importOriginal) => {
  const original = await importOriginal<typeof import("@chemdraft/plugin-nmr-predictor/src/providers/gnn/runtime")>();
  class TripwireRuntime {
    constructor() {
      trip.runtimeConstructed += 1;
    }
    async load(nucleus: "1H" | "13C") {
      return { status: "unavailable" as const, nucleus, reason: "load-failed" as const, message: "test: no model in this run" };
    }
  }
  return { ...original, GnnModelRuntime: TripwireRuntime };
});

import { GNN_MODEL_UNAVAILABLE_CODE, resetSharedPredictorForTests, sharedLookupPredictor, PREDICTION_OPTIONS } from "../application/predictor";
import { nmrGameMakePuzzleCommandId, nmrGamePlayCommandId, nmrGameRefreshCommandId, nmrGameUseLookupCommandId, nmrGameUseModelCommandId } from "../manifest";
import { decodePuzzleCode } from "../puzzles/code";
import { createNmrGameRegistration } from "../register";
import { MODEL_UNAVAILABLE_NOTICE } from "../report/board";
import { keyValue, makeHarness, molecule, sectionTexts } from "./harness";

const realFetch = globalThis.fetch;

type MadeResult = { ok: boolean; data?: { code: string } };

function untouched() {
  expect(trip.runtimeConstructed).toBe(0);
  expect(trip.ortImported).toBe(0);
  expect(trip.fetched).toEqual([]);
}

describe("predictor choice: the model runtime stays untouched until Download", () => {
  beforeEach(() => {
    resetSharedPredictorForTests();
    trip.runtimeConstructed = 0;
    trip.ortImported = 0;
    trip.fetched = [];
    globalThis.fetch = (async (input: unknown) => {
      trip.fetched.push(String(input));
      throw new Error("fetch was called");
    }) as typeof fetch;
  });
  afterAll(() => {
    globalThis.fetch = realFetch;
    resetSharedPredictorForTests();
  });

  it("before the choice, plays and makes puzzles with the HOSE lookup only", { timeout: 60_000 }, async () => {
    const handlers = createNmrGameRegistration().commandHandlers;
    const harness = makeHarness({ molecules: [molecule("CCO")], selection: [molecule("CCO")] });

    const played = await handlers[nmrGamePlayCommandId](harness.context);
    expect(played).toMatchObject({ ok: true, data: { status: "scored" } });
    const report = harness.reports.at(-1)!.report;
    expect(sectionTexts(report)).not.toContain(MODEL_UNAVAILABLE_NOTICE);
    expect(keyValue(report, "Prediction")).toBe("Lookup tables (hose-0.4.0) until you choose");
    const predicted = report.sections.find((section) => section.kind === "linkedFigure" && section.title?.startsWith("Your molecule"));
    expect(predicted && predicted.kind === "linkedFigure" ? predicted.caption : "").toContain("lookup tables");

    const made = (await handlers[nmrGameMakePuzzleCommandId](harness.context)) as MadeResult;
    expect(made.ok).toBe(true);
    const code = made.data!.code;
    expect((await decodePuzzleCode(code)).predictor).toBe("hose-0.4.0");
    untouched();
  });

  it("the lookup predictor ships HOSE values with no model warning", { timeout: 60_000 }, async () => {
    const result = await (await sharedLookupPredictor()).predict({
      structure: { format: "smiles", value: "CCO" },
      nuclei: ["1H", "13C"],
      options: PREDICTION_OPTIONS
    });
    expect(result.resonances.length).toBeGreaterThan(0);
    expect(result.resonances.every((resonance) => resonance.method === "HOSE lookup")).toBe(true);
    expect(result.warnings.map((warning) => warning.code)).not.toContain(GNN_MODEL_UNAVAILABLE_CODE);
    untouched();
  });

  it("after Use lookup tables, still never touches the model runtime", { timeout: 60_000 }, async () => {
    const handlers = createNmrGameRegistration().commandHandlers;
    const harness = makeHarness({ molecules: [molecule("CCO")] });
    await handlers[nmrGameUseLookupCommandId](harness.context);
    await handlers[nmrGamePlayCommandId](harness.context);
    expect(keyValue(harness.reports.at(-1)!.report, "Prediction")).toBe("Lookup tables (hose-0.4.0)");
    untouched();
  });

  it("question boxes: nothing touches the model until Download is chosen; closing the question loads nothing", { timeout: 60_000 }, async () => {
    const handlers = createNmrGameRegistration().commandHandlers;
    let answer: "dismissed" | "model" = "dismissed";
    let touchedAtQuestion = -1;
    const harness = makeHarness({
      molecules: [molecule("CCO")],
      ask: async (request) => {
        if (request.title !== "Choose the predictor") return { status: "dismissed" };
        touchedAtQuestion = trip.runtimeConstructed;
        return answer === "model" ? { status: "chosen", buttonId: "model" } : { status: "dismissed" };
      }
    });
    await handlers[nmrGamePlayCommandId](harness.context);
    // Live re-runs after edits never ask and never load the model.
    await handlers[nmrGameRefreshCommandId](harness.context);
    untouched();

    answer = "model";
    await handlers[nmrGamePlayCommandId](harness.context);
    expect(touchedAtQuestion).toBe(0);
    expect(trip.runtimeConstructed).toBe(1);
    expect(sectionTexts(harness.reports.at(-1)!.report)).toContain(MODEL_UNAVAILABLE_NOTICE);
  });

  it("Download enables the GNN path; a failed load falls back to HOSE and says so", { timeout: 60_000 }, async () => {
    const handlers = createNmrGameRegistration().commandHandlers;
    const harness = makeHarness({ molecules: [molecule("CCO")], selection: [molecule("CCO")] });
    await handlers[nmrGamePlayCommandId](harness.context);
    untouched();

    await handlers[nmrGameUseModelCommandId](harness.context);
    expect(trip.runtimeConstructed).toBe(1);
    const report = harness.reports.at(-1)!.report;
    expect(sectionTexts(report)).toContain(MODEL_UNAVAILABLE_NOTICE);
    // The row reports what produced the shown spectrum, not only the choice.
    expect(keyValue(report, "Prediction")).toBe(
      "Model chosen; this spectrum used lookup tables (hose-0.4.0) because the model could not load"
    );

    const made = (await handlers[nmrGameMakePuzzleCommandId](harness.context)) as MadeResult;
    const code = made.data!.code;
    expect((await decodePuzzleCode(code)).predictor).toBe("hose-0.4.0");
  });
});
