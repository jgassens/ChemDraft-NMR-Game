/**
 * The NMR predictor: GnnShiftPredictor from @chemdraft/plugin-nmr-predictor (pinned to v0.4.0), used as
 * a library. It runs the plugin's graph neural network (trained on NMRShiftDB2 shifts) for ¹H and ¹³C,
 * with the plugin's HOSE lookup as cross-check and fallback. One instance (one parsed copy of the
 * HOSE database, one lazily loaded model per nucleus) is kept per worker in a module-level singleton,
 * so repeated live plays are fast.
 *
 * The game only ever asks for ¹H and ¹³C, so the predictor's ¹⁹F model and table are never read, and
 * the ³¹P table is switched off (`phosphorusDatabase: null`); the package leaves all three out.
 *
 * If the model cannot run (no WebAssembly SIMD, no Web Crypto, a missing file), every atom silently
 * falls back to the HOSE lookup and the result carries the warning NMR_GNN_MODEL_UNAVAILABLE.
 */
import type {
  NmrNucleus,
  NmrPredictionOptions,
  NmrPredictionResult,
  NmrPredictor
} from "@chemdraft/plugin-nmr-predictor/src/domain/contracts";
import type { GnnModelRuntimeOptions } from "@chemdraft/plugin-nmr-predictor/src/providers/gnn/runtime";

/** The same options the NMR predictor plugin uses for its own commands. */
export const PREDICTION_OPTIONS: NmrPredictionOptions = {
  statistic: "median",
  hoseLevels: [4, 3, 2, 1],
  ignoreLabileHydrogens: true
};

export type { NmrNucleus, NmrPredictionResult, NmrPredictor };

/** Warning code the predictor attaches when the GNN model could not be loaded. */
export const GNN_MODEL_UNAVAILABLE_CODE = "NMR_GNN_MODEL_UNAVAILABLE";

/**
 * Identifies which predictor made a spectrum, so a puzzle code can say so. `gnn-0.4.0`: the GNN of the
 * NMR predictor v0.4.0 (HOSE lookup as fallback). `hose-0.4.0`: the same predictor whose model could
 * not load, so every shift is a HOSE lookup value. `hose-0.2.0`: the HOSE lookup of v0.2.0, which made
 * every SM1-SM3 code.
 */
export type PredictorId = string;
export const GNN_PREDICTOR_ID: PredictorId = "gnn-0.4.0";
export const HOSE_FALLBACK_PREDICTOR_ID: PredictorId = "hose-0.4.0";
export const LEGACY_PREDICTOR_ID: PredictorId = "hose-0.2.0";

export function isModelUnavailable(result: NmrPredictionResult): boolean {
  return result.warnings.some((warning) => warning.code === GNN_MODEL_UNAVAILABLE_CODE);
}

/** The predictor that actually produced this result's shifts. */
export function predictorIdOf(result: NmrPredictionResult): PredictorId {
  return isModelUnavailable(result) ? HOSE_FALLBACK_PREDICTOR_ID : GNN_PREDICTOR_ID;
}

/**
 * ONNX Runtime Web's single-threaded WebAssembly loader and binary. The predictor's own default points
 * into a nested `node_modules` that npm hoists away, so the game names the hoisted copy. The literal
 * `new URL(..., import.meta.url)` form is what the packaging build rewrites to co-located files.
 */
export function gameRuntimeUrls(): { mjs: URL; wasm: URL } {
  return {
    mjs: new URL("../../node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.mjs", import.meta.url),
    wasm: new URL("../../node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.wasm", import.meta.url)
  };
}

/** Build a GnnShiftPredictor for the game. Tests and Node scripts pass their own runtime options. */
export async function createGamePredictor(
  runtime: GnnModelRuntimeOptions = {},
  extra: { now?: () => string } = {}
): Promise<NmrPredictor> {
  const [{ GnnShiftPredictor }, { GnnModelRuntime }] = await Promise.all([
    import("@chemdraft/plugin-nmr-predictor/src/providers/gnn/GnnShiftPredictor"),
    import("@chemdraft/plugin-nmr-predictor/src/providers/gnn/runtime")
  ]);
  return new GnnShiftPredictor({
    phosphorusDatabase: null,
    models: new GnnModelRuntime({ runtimeUrls: gameRuntimeUrls, ...runtime }),
    ...extra
  }) as NmrPredictor;
}

let shared: Promise<NmrPredictor> | undefined;
let sharedRuntime: GnnModelRuntimeOptions = {};

/** The shared GnnShiftPredictor, created on first use (the import is code-split and lazy). */
export function sharedPredictor(): Promise<NmrPredictor> {
  if (!shared) {
    shared = createGamePredictor(sharedRuntime).catch((error: unknown) => {
      shared = undefined; // allow a retry on the next play
      throw error;
    });
  }
  return shared;
}

/** Test hook: forget the shared instance, and optionally set the runtime options of the next one. */
export function resetSharedPredictorForTests(runtime: GnnModelRuntimeOptions = {}): void {
  shared = undefined;
  sharedRuntime = runtime;
}

export function isAbortError(error: unknown): boolean {
  if (error instanceof Error && error.name === "AbortError") return true;
  const code = (error as { code?: unknown } | null)?.code;
  return code === "NMR_PREDICTION_CANCELLED";
}
