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
 * If a nucleus's model cannot load (no WebAssembly SIMD, no Web Crypto, a missing file) or fails to run,
 * every atom of that nucleus falls back to the HOSE lookup and the result carries the warning
 * NMR_GNN_MODEL_UNAVAILABLE or NMR_GNN_INFERENCE_FAILED for it. The warnings are per nucleus, so the game
 * reads provenance per nucleus from the resonances themselves (see nucleusSource).
 *
 * The browser warms up both GNN sessions at startup. The lookup predictor can score drawings
 * independently during warmup or after a load failure.
 */
import type {
  NmrNucleus,
  NmrPredictionOptions,
  NmrPredictionResult,
  NmrPredictor,
  NmrResonance
} from "@chemdraft/plugin-nmr-predictor/src/domain/contracts";
import type {
  GnnModelProvider,
  GnnModelRuntimeOptions
} from "@chemdraft/plugin-nmr-predictor/src/providers/gnn/runtime";
import { withDiastereotopicSplit } from "./diastereotopicSplit";
import { enantiomerNeutralStructure } from "./enantiomers";
import { withExchangeableProtons } from "./exchangeableProtons";
import { trackModelDownloads, type ModelDownloadProgress } from "./modelDownload";

export type { ModelDownloadProgress } from "./modelDownload";

/**
 * The game's own prediction options on top of the predictor's. `legacyPipeline: true` reproduces exactly
 * the pipeline every puzzle code without the rules marker was made with: the drawing goes to the predictor
 * as drawn (no enantiomer-neutral input) and only the exchangeable-proton estimates are added (no
 * diastereotopic split). See LEGACY_PREDICTION_OPTIONS. The game strips its options before the upstream
 * predictor sees them.
 */
export type GamePredictionOptions = NmrPredictionOptions & { legacyPipeline?: boolean };
type PredictRequest = Parameters<NmrPredictor["predict"]>[0];

function isLegacy(request: PredictRequest): boolean {
  return (request.options as GamePredictionOptions | undefined)?.legacyPipeline === true;
}

/**
 * The game's ¹H additions at the predictor boundary, shared by the live board, the lookup predictor and
 * the starter generator: labelled exchangeable-proton estimates, then (current rules only) the labelled
 * rule-of-thumb split of diastereotopic CH2 pairs. The result is the pinned predictor's for this
 * structure's atom order, so the split may reuse its diastereotopic-hydrogen disclosure.
 */
function withGameProtonRules(result: NmrPredictionResult, request: PredictRequest): NmrPredictionResult {
  if (!request.nuclei.includes("1H")) return result;
  const exchangeable = withExchangeableProtons(result, request.structure);
  return isLegacy(request) ? exchangeable : withDiastereotopicSplit(exchangeable, request.structure, { fromPinnedPredictor: true });
}

/**
 * The request the upstream predictor sees: under the current rules one representative of the drawing and
 * its mirror image (see enantiomers.ts), under the legacy pipeline the drawing itself; and only the
 * predictor's own options. The atom order, and so every index the game's own additions use, is unchanged.
 */
function upstreamRequest(request: PredictRequest): PredictRequest {
  const structure = isLegacy(request) ? request.structure : enantiomerNeutralStructure(request.structure);
  const { legacyPipeline: _legacy, ...options } = (request.options ?? {}) as GamePredictionOptions;
  const gameOptions = request.options !== undefined && "legacyPipeline" in request.options;
  if (structure === request.structure && !gameOptions) return request;
  return { ...request, structure, ...(gameOptions ? { options } : {}) };
}

/** Keep labile couplings out of the upstream spectrum. The game adds broad singlets separately. */
export const PREDICTION_OPTIONS: NmrPredictionOptions = {
  statistic: "median",
  hoseLevels: [4, 3, 2, 1],
  ignoreLabileHydrogens: true
};

/**
 * PREDICTION_OPTIONS for the legacy pipeline: a puzzle code without the rules marker (see
 * scoredWithLegacyPipeline) is scored against this prediction, the one it was made with.
 */
export const LEGACY_PREDICTION_OPTIONS: GamePredictionOptions = { ...PREDICTION_OPTIONS, legacyPipeline: true };

export type { NmrNucleus, NmrPredictionResult, NmrPredictor };

/** Warning code the predictor attaches when the GNN model could not be loaded. */
export const GNN_MODEL_UNAVAILABLE_CODE = "NMR_GNN_MODEL_UNAVAILABLE";

/**
 * Identifies which predictor made a spectrum, so a puzzle code can say so. `gnn-0.4.0`: the GNN of the
 * NMR predictor v0.4.0 (HOSE lookup as fallback). `hose-0.4.0`: the HOSE lookup tables of v0.4.0, used
 * during model warmup or because the model could not load. `hose-0.2.0`: the HOSE lookup of v0.2.0,
 * which made every SM1-SM3 code.
 */
export type PredictorId = string;
export const GNN_PREDICTOR_ID: PredictorId = "gnn-0.4.0";
export const HOSE_FALLBACK_PREDICTOR_ID: PredictorId = "hose-0.4.0";
export const LEGACY_PREDICTOR_ID: PredictorId = "hose-0.2.0";

/** The HOSE lookup tables of v0.4.0. */
export const HOSE_PREDICTOR_ID: PredictorId = HOSE_FALLBACK_PREDICTOR_ID;

/**
 * Total size, in whole megabytes (10^6 bytes), of what the GNN path fetches from the packaged plugin:
 * the ¹H and ¹³C model files plus ONNX Runtime Web's WebAssembly loader and binary (18,684,484 bytes
 * for v0.4.0 / onnxruntime-web 1.22.0). A test re-measures the installed files.
 */
export const MODEL_DOWNLOAD_MB = 19;

/** Backend id the standalone lookup predictor stamps on its results. */
export const LOOKUP_BACKEND_ID = "spectrum-match.hose-lookup";

/** Warning code the predictor attaches when the GNN ran into an error for a nucleus (HOSE shifts there). */
export const GNN_INFERENCE_FAILED_CODE = "NMR_GNN_INFERENCE_FAILED";

/** The predictor's per-resonance label for a GNN value (v0.4.0 `GNN_METHOD_LABEL`). */
export const GNN_METHOD_LABEL = "GNN prediction";

export function isModelResonance(resonance: NmrResonance): boolean {
  return resonance.method === GNN_METHOD_LABEL || resonance.evidence?.method === "gnn";
}

/**
 * A resonance whose shift came from the GNN: a model resonance, or a diastereotopic split half (itself
 * labelled a rule estimate) whose predicted mean the GNN supplied (`diastereotopicMeanProvenance`).
 */
function isGnnDerived(resonance: NmrResonance): boolean {
  if (isModelResonance(resonance)) return true;
  const mean = (resonance as { diastereotopicMeanProvenance?: Pick<NmrResonance, "method" | "evidence"> })
    .diastereotopicMeanProvenance;
  return mean !== undefined && (mean.method === GNN_METHOD_LABEL || mean.evidence?.method === "gnn");
}

/**
 * What actually produced one nucleus of a result:
 * - `gnn`: at least one resonance is a GNN prediction (the rest are HOSE values where the GNN declined);
 * - `lookup`: the standalone lookup tables;
 * - `model-unavailable`: the model for this nucleus could not load, so every shift is a HOSE value;
 * - `inference-failed`: the model loaded but failed to run for this nucleus, so every shift is HOSE;
 * - `model-declined`: the model ran and declined every atom, so every shift is HOSE;
 * - `no-atoms`: the molecule has no atoms of this nucleus (no carbon in water, no hydrogen in CCl4), so
 *   there are no resonances and nothing for any predictor to claim or decline.
 */
export type NucleusSource =
  | "gnn"
  | "lookup"
  | "model-unavailable"
  | "inference-failed"
  | "model-declined"
  | "no-atoms";

/** The game's nuclei, in the order a mixed predictor id lists them. */
const ID_NUCLEI: readonly ("1H" | "13C")[] = ["1H", "13C"];
const ID_PREFIX: Partial<Record<NmrNucleus, string>> = { "1H": "h", "13C": "c" };

/** The result came from the standalone lookup tables. */
export function isLookupResult(result: NmrPredictionResult): boolean {
  return result.backend.id === LOOKUP_BACKEND_ID;
}

/** A warning is about `nucleus` when its details name it; a warning naming no nucleus covers them all. */
function warnsFor(result: NmrPredictionResult, code: string, nucleus: NmrNucleus): boolean {
  return result.warnings.some((warning) => {
    if (warning.code !== code) return false;
    const named = (warning.details as { nucleus?: unknown } | undefined)?.nucleus;
    return named === undefined || named === nucleus;
  });
}

/**
 * Which predictor produced `nucleus`. The resonances are authoritative (a GNN value carries the method
 * "GNN prediction"); the warnings only say why a nucleus without one fell back to the HOSE lookup.
 */
export function nucleusSource(result: NmrPredictionResult, nucleus: NmrNucleus): NucleusSource {
  if (isLookupResult(result)) return "lookup";
  const gnn = result.resonances.some(
    resonance => resonance.nucleus === nucleus && isGnnDerived(resonance)
  );
  if (gnn) return "gnn";
  if (warnsFor(result, GNN_INFERENCE_FAILED_CODE, nucleus)) return "inference-failed";
  if (warnsFor(result, GNN_MODEL_UNAVAILABLE_CODE, nucleus)) return "model-unavailable";
  if (!result.resonances.some((resonance) => resonance.nucleus === nucleus)) return "no-atoms";
  return "model-declined";
}

/** The model fell back to the HOSE lookup for `nucleus` because it could not load or could not run. */
export function isModelFallback(source: NucleusSource): boolean {
  return source === "model-unavailable" || source === "inference-failed";
}

/** The nuclei a result has shifts for, in the game's order; `within` narrows them (e.g. a puzzle's). */
export function predictedNuclei<N extends NmrNucleus = "1H" | "13C">(
  result: NmrPredictionResult,
  within: readonly N[] = ID_NUCLEI as readonly NmrNucleus[] as readonly N[]
): N[] {
  const present = within.filter((nucleus) => result.resonances.some((resonance) => resonance.nucleus === nucleus));
  return present.length > 0 ? present : [...within];
}

/**
 * The predictor id of one nucleus of a result. `hose-0.4.0` when the lookup tables were chosen or the
 * model could not load or run for this nucleus; otherwise `gnn-0.4.0`. A nucleus whose every atom the
 * running GNN declined is still `gnn-0.4.0`: the declines are the GNN predictor's own deterministic
 * output, the same on every machine where the model loads, unlike a load or inference failure. A nucleus
 * with no atoms at all is also `gnn-0.4.0` (the chosen predictor's id, as before this state existed):
 * there is nothing to produce, so the id only records which predictor ran and keeps puzzle codes stable.
 */
export function nucleusPredictorId(result: NmrPredictionResult, nucleus: NmrNucleus): PredictorId {
  const source = nucleusSource(result, nucleus);
  return source === "gnn" || source === "model-declined" || source === "no-atoms" ? GNN_PREDICTOR_ID : HOSE_PREDICTOR_ID;
}

/**
 * One id for several nuclei: the shared id when they agree, otherwise a mixed id naming each, e.g.
 * `h.hose-0.4.0.c.gnn-0.4.0` (¹H from the HOSE lookup, ¹³C from the GNN). It fits the SM4 predictor-id
 * pattern, so every SM4 decoder reads it.
 */
export function combinePredictorIds(byNucleus: readonly (readonly [NmrNucleus, PredictorId])[]): PredictorId {
  const ids = [...new Set(byNucleus.map(([, id]) => id))];
  if (ids.length <= 1) return ids[0] ?? HOSE_PREDICTOR_ID;
  return ID_NUCLEI.flatMap((nucleus) => {
    const entry = byNucleus.find(([candidate]) => candidate === nucleus);
    return entry ? [`${ID_PREFIX[nucleus]}.${entry[1]}`] : [];
  }).join(".");
}

const MIXED_ID_PATTERN = /^h\.([a-z][a-z0-9-]*-\d+\.\d+\.\d+)\.c\.([a-z][a-z0-9-]*-\d+\.\d+\.\d+)$/;

/** The id of one nucleus inside a (possibly mixed) predictor id. */
export function predictorForNucleus(id: PredictorId, nucleus: NmrNucleus): PredictorId {
  const mixed = MIXED_ID_PATTERN.exec(id);
  if (!mixed) return id;
  return nucleus === "1H" ? mixed[1] : nucleus === "13C" ? mixed[2] : id;
}

/** A (possibly mixed) predictor id narrowed to `nuclei`. */
export function restrictPredictorId(id: PredictorId, nuclei: readonly NmrNucleus[]): PredictorId {
  if (!MIXED_ID_PATTERN.test(id) || nuclei.length === 0) return id;
  return combinePredictorIds(nuclei.map((nucleus) => [nucleus, predictorForNucleus(id, nucleus)] as const));
}

/**
 * The predictor that actually produced this result's shifts, per nucleus: one id when every nucleus
 * agrees, a mixed id otherwise. `nuclei` limits it to those (e.g. a puzzle's); nuclei without shifts
 * are left out.
 */
export function predictorIdOf(result: NmrPredictionResult, nuclei: readonly NmrNucleus[] = ID_NUCLEI): PredictorId {
  return combinePredictorIds(
    predictedNuclei(result, nuclei).map((nucleus) => [nucleus, nucleusPredictorId(result, nucleus)] as const)
  );
}

/** True when the model could not load (or run) for any of `nuclei`, so they fell back to the HOSE lookup. */
export function isModelUnavailable(result: NmrPredictionResult, nuclei: readonly NmrNucleus[] = ID_NUCLEI): boolean {
  return predictedNuclei(result, nuclei).some((nucleus) => isModelFallback(nucleusSource(result, nucleus)));
}

/**
 * ONNX Runtime Web's single-threaded WebAssembly loader and binary. Vite emits these as
 * independent assets, which the runtime fetches only when it creates a model session.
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
  extra: { now?: () => string } = {},
  prepareModels?: (models: GnnModelProvider) => Promise<void>
): Promise<NmrPredictor> {
  const [{ GnnShiftPredictor }, { GnnModelRuntime }] = await Promise.all([
    import("@chemdraft/plugin-nmr-predictor/src/providers/gnn/GnnShiftPredictor"),
    import("@chemdraft/plugin-nmr-predictor/src/providers/gnn/runtime")
  ]);
  const models = new GnnModelRuntime({ runtimeUrls: gameRuntimeUrls, ...runtime });
  await prepareModels?.(models);
  const inner = new GnnShiftPredictor({
    phosphorusDatabase: null,
    models,
    ...extra
  });
  return {
    getCapabilities: () => inner.getCapabilities(),
    async predict(request, signal) {
      return withGameProtonRules(await inner.predict(upstreamRequest(request), signal), request);
    }
  };
}

/** Warm both sessions in the predictor that will later score drawings. The upstream runtime still
 * verifies each weight's checksum. Give ONNX the streamed binary so it does not fetch it again. */
export async function loadGamePredictor(report: (progress: ModelDownloadProgress) => void): Promise<NmrPredictor> {
  const fetchAsset = trackModelDownloads(3, report);
  // The runtime starts the binary download while reading the two weight files.
  let wasm: Promise<Uint8Array>;
  return createGamePredictor({
    fetchAsset,
    loadOrt: async () => {
      const [ort, binary] = await Promise.all([import("onnxruntime-web/wasm"), wasm]);
      ort.env.wasm.wasmBinary = binary;
      return ort;
    }
  }, {}, async models => {
    wasm = fetchAsset(gameRuntimeUrls().wasm);
    const [outcomes] = await Promise.all([Promise.all(ID_NUCLEI.map(nucleus => models.load(nucleus))), wasm]);
    const failure = outcomes.find(outcome => outcome.status === "unavailable");
    if (failure) throw new Error(failure.message);
  });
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
    message: "Scoring with the lookup tables."
  })
};

/**
 * The lookup-tables predictor: GnnShiftPredictor with a model provider that never loads, so the GNN
 * runtime is never constructed, ONNX Runtime is never imported and no model file is fetched. The
 * "model unavailable" warnings from this provider are dropped. The result identifies the lookup
 * backend, while the worker reports the model's loading or failure state separately.
 */
export async function createLookupPredictor(extra: { now?: () => string } = {}): Promise<NmrPredictor> {
  const { GnnShiftPredictor } = await import("@chemdraft/plugin-nmr-predictor/src/providers/gnn/GnnShiftPredictor");
  const inner = new GnnShiftPredictor({ phosphorusDatabase: null, models: LOOKUP_ONLY_MODELS, ...extra });
  return {
    getCapabilities: () => inner.getCapabilities(),
    async predict(request, signal) {
      const raw = await inner.predict(upstreamRequest(request), signal);
      const result = withGameProtonRules(raw, request);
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
