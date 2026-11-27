/**
 * Type-only view of @chemdraft/plugin-nmr-predictor@0.2.0's OclHosePredictor, used by `tsc` alone
 * (tsconfig `paths`). The predictor ships TypeScript source without its own tsconfig, and one line of
 * it does not pass this repo's strict settings; declaring its public shape here keeps `tsc` from
 * type-checking the predictor's internals. Vite, tsx and vitest ignore `paths` and load the real module.
 */
import type {
  NmrPredictionRequest,
  NmrPredictionResult,
  NmrPredictor,
  NmrPredictorCapabilities
} from "@chemdraft/plugin-nmr-predictor/src/domain/contracts";

export interface OclHosePredictorOptions {
  now?: () => string;
}

export declare class OclHosePredictor implements NmrPredictor {
  constructor(options?: OclHosePredictorOptions);
  readonly provenance: { name: string; license: string; licenseUrl?: string; attribution?: string; version: string };
  getCapabilities(): NmrPredictorCapabilities;
  predict(request: NmrPredictionRequest, signal?: AbortSignal): Promise<NmrPredictionResult>;
}
