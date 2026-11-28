/**
 * Type-only view of @chemdraft/plugin-nmr-predictor@0.4.0's GnnShiftPredictor, used by `tsc` alone
 * (tsconfig.typecheck.json `paths`), for the same reason as oclHosePredictor.d.ts: the predictor ships
 * TypeScript source that does not pass this repo's strict settings everywhere. Only the options the
 * game uses are declared. Vite, tsx and vitest ignore `paths` and load the real module.
 */
import type {
  NmrPredictionRequest,
  NmrPredictionResult,
  NmrPredictor,
  NmrPredictorCapabilities
} from "@chemdraft/plugin-nmr-predictor/src/domain/contracts";
import type { GnnModelProvider } from "@chemdraft/plugin-nmr-predictor/src/providers/gnn/runtime";

export interface GnnShiftPredictorOptions {
  /** Model source. Default: the bundled models, loaded lazily. */
  models?: GnnModelProvider;
  /** HOSE lookup engine. Default: an OclHosePredictor with the same options. */
  hose?: NmrPredictor;
  /** Overrides the bundled ³¹P table; null runs without one. */
  phosphorusDatabase?: null;
  now?: () => string;
}

export declare const GNN_HOSE_BACKEND_ID: string;

export declare class GnnShiftPredictor implements NmrPredictor {
  constructor(options?: GnnShiftPredictorOptions);
  getCapabilities(): Promise<NmrPredictorCapabilities>;
  predict(request: NmrPredictionRequest, signal?: AbortSignal): Promise<NmrPredictionResult>;
}
