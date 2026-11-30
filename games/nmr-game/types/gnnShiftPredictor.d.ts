/**
 * TypeScript uses this type-only view of GnnShiftPredictor v0.4.0 through the workspace paths.
 * The predictor ships source that does not pass the workspace's strict settings everywhere.
 * Vite, tsx and Vitest load the real module.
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
