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
 *
 * The student chooses first: "model" (the GNN, as above) or "lookup" (the HOSE lookup tables only).
 * Until they choose, and whenever they chose lookup, the game uses the lookup predictor, which never
 * constructs the model runtime, imports ONNX Runtime or fetches a model file.
 */
import type {
  NmrNucleus,
  NmrPredictionOptions,
  NmrPredictionResult,
  NmrPredictor
} from "@chemdraft/plugin-nmr-predictor/src/domain/contracts";
import type {
  GnnModelProvider,
  GnnModelRuntimeOptions
} from "@chemdraft/plugin-nmr-predictor/src/providers/gnn/runtime";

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
 * NMR predictor v0.4.0 (HOSE lookup as fallback). `hose-0.4.0`: the HOSE lookup tables of v0.4.0, used
 * because the student chose them or because the model could not load (the shifts are the same either
 * way). `hose-0.2.0`: the HOSE lookup of v0.2.0, which made every SM1-SM3 code.
 */
export type PredictorId = string;
export const GNN_PREDICTOR_ID: PredictorId = "gnn-0.4.0";
export const HOSE_FALLBACK_PREDICTOR_ID: PredictorId = "hose-0.4.0";
export const LEGACY_PREDICTOR_ID: PredictorId = "hose-0.2.0";

/** The HOSE lookup tables of v0.4.0 (the student's choice, or the GNN's fallback). */
export const HOSE_PREDICTOR_ID: PredictorId = HOSE_FALLBACK_PREDICTOR_ID;

/** What the student picked on the board: the GNN model, or the HOSE lookup tables. */
export type PredictorChoice = "model" | "lookup";

/**
 * Total size, in whole megabytes (10^6 bytes), of what the GNN path fetches from the packaged plugin:
 * the ¹H and ¹³C model files plus ONNX Runtime Web's WebAssembly loader and binary (18,684,484 bytes
 * for v0.4.0 / onnxruntime-web 1.22.0). A test re-measures the installed files.
 */
export const MODEL_DOWNLOAD_MB = 19;

/** Backend id the lookup predictor stamps on its results, so the board can tell a choice from a failure. */
export const LOOKUP_BACKEND_ID = "spectrum-match.hose-lookup";

export function isModelUnavailable(result: NmrPredictionResult): boolean {
  return result.warnings.some((warning) => warning.code === GNN_MODEL_UNAVAILABLE_CODE);
}

/** The result came from the lookup tables the student chose (no model involved). */
export function isLookupResult(result: NmrPredictionResult): boolean {
  return result.backend.id === LOOKUP_BACKEND_ID;
}

/** The predictor that actually produced this result's shifts. */
export function predictorIdOf(result: NmrPredictionResult): PredictorId {
  return isLookupResult(result) || isModelUnavailable(result) ? HOSE_PREDICTOR_ID : GNN_PREDICTOR_ID;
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

/**
 * A model provider that loads nothing: every ¹H/¹³C class takes the predictor's HOSE lookup path, the
 * same values the GNN predictor ships when its model cannot load.
 */
const LOOKUP_ONLY_MODELS: GnnModelProvider = {
  load: async (nucleus) => ({
    status: "unavailable",
    nucleus,
    reason: "missing",
    message: "The student chose the lookup tables."
  })
};

/**
 * The lookup-tables predictor: GnnShiftPredictor with a model provider that never loads, so the GNN
 * runtime is never constructed, ONNX Runtime is never imported and no model file is fetched. The
 * "model unavailable" warnings that path produces are dropped (nothing failed; the student chose this),
 * and the result's backend id says it was the lookup.
 */
export async function createLookupPredictor(extra: { now?: () => string } = {}): Promise<NmrPredictor> {
  const { GnnShiftPredictor } = await import("@chemdraft/plugin-nmr-predictor/src/providers/gnn/GnnShiftPredictor");
  const inner = new GnnShiftPredictor({ phosphorusDatabase: null, models: LOOKUP_ONLY_MODELS, ...extra });
  return {
    getCapabilities: () => inner.getCapabilities(),
    async predict(request, signal) {
      const result = await inner.predict(request, signal);
      return {
        ...result,
        backend: { ...result.backend, id: LOOKUP_BACKEND_ID },
        warnings: result.warnings.filter((warning) => warning.code !== GNN_MODEL_UNAVAILABLE_CODE)
      };
    }
  };
}

let sharedLookup: Promise<NmrPredictor> | undefined;

/** The shared lookup-tables predictor, created on first use. */
export function sharedLookupPredictor(): Promise<NmrPredictor> {
  if (!sharedLookup) {
    sharedLookup = createLookupPredictor().catch((error: unknown) => {
      sharedLookup = undefined;
      throw error;
    });
  }
  return sharedLookup;
}

/** The predictor for the student's choice; no choice yet means the lookup tables. */
export function predictorFor(choice: PredictorChoice | undefined): Promise<NmrPredictor> {
  return choice === "model" ? sharedPredictor() : sharedLookupPredictor();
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
  sharedLookup = undefined;
  sharedRuntime = runtime;
}

export function isAbortError(error: unknown): boolean {
  if (error instanceof Error && error.name === "AbortError") return true;
  const code = (error as { code?: unknown } | null)?.code;
  return code === "NMR_PREDICTION_CANCELLED";
}
