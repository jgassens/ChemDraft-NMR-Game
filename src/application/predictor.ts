/**
 * The NMR predictor: OclHosePredictor from @chemdraft/plugin-nmr-predictor (pinned to v0.2.0),
 * used as a library. One instance (and therefore one parsed copy of its bundled nmrshiftdb2-derived
 * database) is kept per worker in a module-level singleton, so repeated live plays are fast.
 */
import type {
  NmrNucleus,
  NmrPredictionOptions,
  NmrPredictionResult,
  NmrPredictor
} from "@chemdraft/plugin-nmr-predictor/src/domain/contracts";

/** The same options the NMR predictor plugin uses for its own commands. */
export const PREDICTION_OPTIONS: NmrPredictionOptions = {
  statistic: "median",
  hoseLevels: [4, 3, 2, 1],
  ignoreLabileHydrogens: true
};

export type { NmrNucleus, NmrPredictionResult, NmrPredictor };

let shared: Promise<NmrPredictor> | undefined;

/** The shared OclHosePredictor, created on first use (the import is code-split and lazy). */
export function sharedOclPredictor(): Promise<NmrPredictor> {
  if (!shared) {
    shared = import("@chemdraft/plugin-nmr-predictor/src/providers/ocl/OclHosePredictor")
      .then(({ OclHosePredictor }) => new OclHosePredictor() as NmrPredictor)
      .catch((error: unknown) => {
        shared = undefined; // allow a retry on the next play
        throw error;
      });
  }
  return shared;
}

/** Test hook: forget the shared instance. */
export function resetSharedPredictorForTests(): void {
  shared = undefined;
}

export function isAbortError(error: unknown): boolean {
  if (error instanceof Error && error.name === "AbortError") return true;
  const code = (error as { code?: unknown } | null)?.code;
  return code === "NMR_PREDICTION_CANCELLED";
}
