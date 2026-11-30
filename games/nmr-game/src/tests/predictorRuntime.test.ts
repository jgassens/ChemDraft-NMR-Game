import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

const trip = vi.hoisted(() => {
  const counters = { runtimeConstructed: 0, ortImported: 0, fetched: [] as string[] };
  // Stub fetch before the predictor module is evaluated, so an import-time download is recorded too.
  vi.stubGlobal("fetch", async (input: unknown) => {
    counters.fetched.push(String(input));
    throw new Error("fetch was called");
  });
  return counters;
});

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

import { GNN_MODEL_UNAVAILABLE_CODE, LOOKUP_BACKEND_ID, resetSharedPredictorForTests, sharedLookupPredictor, sharedPredictor, PREDICTION_OPTIONS } from "../application/predictor";
import { isExchangeableResonance } from "../application/exchangeableProtons";

// What evaluating the predictor module did, recorded before any test resets the counters.
const atImport = { runtimeConstructed: trip.runtimeConstructed, ortImported: trip.ortImported, fetched: [...trip.fetched] };

const request = { structure: { format: "smiles", value: "CCO" }, nuclei: ["1H", "13C"], options: PREDICTION_OPTIONS } as const;

describe("the lookup and model runtimes", () => {
  beforeEach(() => {
    resetSharedPredictorForTests();
    trip.runtimeConstructed = 0;
    trip.ortImported = 0;
    trip.fetched = [];
    vi.stubGlobal("fetch", async (input: unknown) => {
      trip.fetched.push(String(input));
      throw new Error("fetch was called");
    });
  });
  afterAll(() => {
    vi.unstubAllGlobals();
    resetSharedPredictorForTests();
  });

  it("uses the HOSE tables without touching the model runtime", async () => {
    expect(atImport).toEqual({ runtimeConstructed: 0, ortImported: 0, fetched: [] });
    const result = await (await sharedLookupPredictor()).predict(request);
    expect(result.backend.id).toBe(LOOKUP_BACKEND_ID);
    const shifts = result.resonances.filter(resonance => !isExchangeableResonance(resonance));
    expect(shifts.length).toBeGreaterThan(0);
    expect(shifts.every(resonance => resonance.method === "HOSE lookup")).toBe(true);
    expect(result.resonances.find(isExchangeableResonance)).toMatchObject({ source: "rule-estimate" });
    expect(result.warnings.map(warning => warning.code)).not.toContain(GNN_MODEL_UNAVAILABLE_CODE);
    expect(trip.runtimeConstructed).toBe(0);
    expect(trip.ortImported).toBe(0);
    expect(trip.fetched).toEqual([]);
  }, 60_000);

  it("reports HOSE fallback when the model cannot load", async () => {
    await (await sharedLookupPredictor()).predict(request);
    expect(trip.runtimeConstructed).toBe(0);
    const result = await (await sharedPredictor()).predict(request);
    expect(trip.runtimeConstructed).toBe(1);
    const shifts = result.resonances.filter(resonance => !isExchangeableResonance(resonance));
    expect(shifts.length).toBeGreaterThan(0);
    expect(shifts.every(resonance => resonance.method === "HOSE lookup")).toBe(true);
    expect(result.warnings.map(warning => warning.code)).toContain(GNN_MODEL_UNAVAILABLE_CODE);
    expect(await sharedPredictor()).toBe(await sharedPredictor());
  }, 60_000);
});
